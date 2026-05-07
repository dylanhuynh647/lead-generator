import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { load } from 'cheerio';
import { Repository } from 'typeorm';
import { filterBusinessEmails } from '../common/email-blocklist';
import { AgentRunLog, AgentRunStep } from '../entities/agent-run-log.entity';
import { AgentRunOutcome, LeadSourceType } from '../entities/enums';
import { Lead } from '../entities/lead.entity';
import { ProductProfile } from '../entities/product-profile.entity';
import {
  resolveAiBackupModel,
  resolveAiBaseUrl,
  resolveAiModel,
  resolveOpenRouterApiKey,
} from '../ai/ai.config';
import { extractEmailsFromText } from './extract-emails';
import { parseHtmlPage } from './html.util';
import { ScraperService } from './scraper.service';
import type { WebsiteLeadPayload } from './website.adapter';
import {
  normalizeHref,
  registrableHost,
  sameRegistrableDomain,
} from './url.util';

type AgentPersistResult = {
  persisted: boolean;
  score: number;
  leadId?: string;
};

type AgentPersistLeadFn = (
  payload: WebsiteLeadPayload,
) => Promise<AgentPersistResult>;

export type AgentRunExecutionInput = {
  scrapeJobId: string;
  companyUrl: string;
  seed: WebsiteLeadPayload;
  sourceType: LeadSourceType;
  profile: ProductProfile | null;
  persistLead: AgentPersistLeadFn;
};

export type AgentRunExecutionResult = {
  outcome: AgentRunOutcome;
  persisted: boolean;
  leadId: string | null;
  score: number;
  toolCallsUsed: number;
  durationMs: number;
  tokensUsed: number | null;
  skippedReason?: string;
};

type ChatToolCall = {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
};

type ChatMessage = {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  tool_call_id?: string;
  name?: string;
  tool_calls?: ChatToolCall[];
};

type CachedLink = {
  href: string;
  text: string;
};

type CachedPage = {
  url: string;
  text: string;
  links: string[];
  linkRecords: CachedLink[];
};

const DEFAULT_SYSTEM_PROMPT = `You are a web scraping agent. Your goal is to find a valid business
contact email address for the company at the given URL.

You have access to a set of tools. Use them step by step.
Observe the result of each tool before deciding your next action.

Rules:
- Only collect emails from business domains. Never collect Gmail,
  Hotmail, Yahoo or other personal email addresses.
- Do not attempt to bypass login walls or paywalls. Call mark_skip instead.
- Do not make more than 8 tool calls. If you have not found an email
  by then, call mark_skip with reason "agent_exhausted".
- If the domain already exists in the database, call mark_skip
  with reason "duplicate".
- Always prefer role-based emails (info@, contact@, sales@)
  over personal name emails where both are available.
- When done, either store_lead or mark_skip. Never do both.`;

@Injectable()
export class Tier2AgentService {
  private readonly logger = new Logger(Tier2AgentService.name);
  private readonly apiKey: string;
  private readonly aiBaseUrl: string;
  private readonly model: string;
  private readonly backupModel: string;
  private readonly maxToolCalls: number;
  private readonly timeoutMs: number;
  private readonly maxConcurrentRuns: number;
  private readonly systemPrompt: string;
  private activeRuns = 0;

  constructor(
    private readonly config: ConfigService,
    private readonly scraper: ScraperService,
    @InjectRepository(AgentRunLog)
    private readonly agentRunLogs: Repository<AgentRunLog>,
    @InjectRepository(Lead)
    private readonly leads: Repository<Lead>,
  ) {
    this.apiKey = resolveOpenRouterApiKey(this.config);
    this.aiBaseUrl = resolveAiBaseUrl(this.config);
    this.model = resolveAiModel(this.config);
    this.backupModel = resolveAiBackupModel(this.config);
    this.maxToolCalls = clampInt(
      this.config.get('AGENT_MAX_TOOL_CALLS'),
      8,
      1,
      20,
    );
    this.timeoutMs = clampInt(
      this.config.get('AGENT_TIMEOUT_MS'),
      30_000,
      3_000,
      120_000,
    );
    this.maxConcurrentRuns = clampInt(
      this.config.get('TIER2_MAX_CONCURRENCY'),
      2,
      1,
      12,
    );
    const override = (
      this.config.get<string>('AGENT_SYSTEM_PROMPT_OVERRIDE') ?? ''
    ).trim();
    this.systemPrompt = override || DEFAULT_SYSTEM_PROMPT;

    this.logger.log(
      `Tier 2 agent configured for model ${this.model} (backup=${this.backupModel}) via ${this.aiBaseUrl}`,
    );
  }

  async run(input: AgentRunExecutionInput): Promise<AgentRunExecutionResult> {
    const startedAt = Date.now();
    const releaseSlot = await this.acquireSlot();

    const steps: AgentRunStep[] = [];
    const pageCache = new Map<string, CachedPage>();
    const domainHint = input.seed.domain || registrableHost(input.companyUrl);

    let toolCallsUsed = 0;
    let tokensUsedTotal = 0;
    let outcome = AgentRunOutcome.SKIPPED;
    let persisted = false;
    let leadId: string | null = null;
    let score = 0;
    let skippedReason: string | undefined;
    let finalised = false;

    const markFinalSkip = (
      reason: string,
      skipOutcome: AgentRunOutcome,
    ): void => {
      if (finalised) return;
      finalised = true;
      skippedReason = reason;
      outcome = skipOutcome;
      steps.push({
        tool: 'mark_skip',
        input: {
          url: input.companyUrl,
          reason,
        },
        output: {
          skipped: true,
        },
      });
    };

    try {
      if (!this.apiKey) {
        markFinalSkip('agent_not_configured', AgentRunOutcome.SKIPPED);
      }

      const messages: ChatMessage[] = [
        {
          role: 'system',
          content: this.systemPrompt,
        },
        {
          role: 'user',
          content: [
            `Company URL: ${input.companyUrl}`,
            `Company name hint: ${input.seed.companyName || 'unknown'}`,
            `Domain hint: ${domainHint || 'unknown'}`,
            `Search query hint: ${input.seed.searchQuery || 'none'}`,
            'Find one valid business contact email. Use tools and finish with store_lead or mark_skip.',
          ].join('\n'),
        },
      ];

      while (!finalised) {
        const elapsed = Date.now() - startedAt;
        const remaining = this.timeoutMs - elapsed;
        if (remaining <= 0) {
          markFinalSkip('agent_exhausted', AgentRunOutcome.TIMEOUT);
          break;
        }

        if (toolCallsUsed >= this.maxToolCalls) {
          markFinalSkip('agent_exhausted', AgentRunOutcome.SKIPPED);
          break;
        }

        const completion = await this.requestCompletion(messages, remaining);
        if (completion.tokensUsed != null) {
          tokensUsedTotal += completion.tokensUsed;
        }

        const toolCalls = completion.toolCalls;
        messages.push({
          role: 'assistant',
          content: completion.content,
          tool_calls: toolCalls.length ? toolCalls : undefined,
        });

        if (!toolCalls.length) {
          messages.push({
            role: 'user',
            content: 'You must now call either store_lead or mark_skip.',
          });
          continue;
        }

        for (const call of toolCalls) {
          if (toolCallsUsed >= this.maxToolCalls) {
            markFinalSkip('agent_exhausted', AgentRunOutcome.SKIPPED);
            break;
          }

          toolCallsUsed += 1;
          const args = parseJsonObject(call.function.arguments);
          const result = await this.executeTool(call.function.name, args, {
            input,
            pageCache,
          });

          steps.push({
            tool: call.function.name,
            input: args,
            output: this.logSafe(result.modelOutput),
          });

          messages.push({
            role: 'tool',
            tool_call_id: call.id,
            name: call.function.name,
            content: JSON.stringify(result.modelOutput),
          });

          if (result.final) {
            finalised = true;
            outcome = result.final.outcome;
            leadId = result.final.leadId ?? null;
            persisted = result.final.persisted;
            score = result.final.score ?? 0;
            skippedReason = result.final.skippedReason;
            break;
          }
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(
        `Tier 2 agent run failed for ${input.companyUrl}: ${message}`,
      );
      if (!finalised) {
        markFinalSkip('agent_runtime_error', AgentRunOutcome.SKIPPED);
      }
    } finally {
      const durationMs = Date.now() - startedAt;
      await this.agentRunLogs.save(
        this.agentRunLogs.create({
          scrapeJobId: input.scrapeJobId,
          leadId,
          companyUrl: input.companyUrl,
          steps,
          outcome,
          toolCallsUsed,
          durationMs,
          tokensUsed: tokensUsedTotal > 0 ? tokensUsedTotal : null,
        }),
      );
      releaseSlot();
    }

    return {
      outcome,
      persisted,
      leadId,
      score,
      toolCallsUsed,
      durationMs: Date.now() - startedAt,
      tokensUsed: tokensUsedTotal > 0 ? tokensUsedTotal : null,
      skippedReason,
    };
  }

  private async executeTool(
    toolName: string,
    args: Record<string, unknown>,
    ctx: {
      input: AgentRunExecutionInput;
      pageCache: Map<string, CachedPage>;
    },
  ): Promise<{
    modelOutput: Record<string, unknown>;
    final?: {
      outcome: AgentRunOutcome;
      persisted: boolean;
      leadId?: string;
      score?: number;
      skippedReason?: string;
    };
  }> {
    try {
      switch (toolName) {
        case 'fetch_page': {
          const url = String(args.url ?? '').trim();
          const page = await this.fetchPage(
            url,
            ctx.input.companyUrl,
            ctx.pageCache,
          );
          return {
            modelOutput: {
              text: page.text,
              links: page.links,
            },
          };
        }

        case 'extract_emails': {
          const text = String(args.text ?? '');
          const emails = filterBusinessEmails(
            extractEmailsFromText(text),
          ).slice(0, 12);
          return {
            modelOutput: {
              emails,
            },
          };
        }

        case 'follow_link': {
          const baseUrl = String(args.baseUrl ?? ctx.input.companyUrl).trim();
          const hint = String(args.linkHint ?? '')
            .trim()
            .toLowerCase();
          const basePage = await this.fetchPage(
            baseUrl,
            ctx.input.companyUrl,
            ctx.pageCache,
          );

          const candidates = basePage.linkRecords
            .map((link) => ({
              link,
              score: this.scoreLinkHint(link, hint),
            }))
            .filter((row) => row.score > 0)
            .sort((a, b) => b.score - a.score);

          if (!candidates.length) {
            return {
              modelOutput: {
                url: null,
                text: '',
                error: 'link_not_found',
              },
            };
          }

          const selected = candidates[0].link.href;
          const page = await this.fetchPage(
            selected,
            ctx.input.companyUrl,
            ctx.pageCache,
          );
          return {
            modelOutput: {
              url: page.url,
              text: page.text,
            },
          };
        }

        case 'check_duplicate': {
          const incoming = String(args.domain ?? '')
            .trim()
            .toLowerCase();
          const domain = incoming || registrableHost(ctx.input.companyUrl);
          if (!domain) {
            return { modelOutput: { exists: false } };
          }
          const existing = await this.leads.findOne({ where: { domain } });
          return {
            modelOutput: {
              exists: !!existing,
              leadId: existing?.id,
            },
          };
        }

        case 'store_lead': {
          const data = asRecord(args.data);
          const payload = this.buildPayloadFromToolData(data, ctx.input);
          if (!payload.emails.length) {
            return {
              modelOutput: {
                stored: false,
                error: 'no_business_email',
              },
            };
          }

          const duplicateDomain =
            payload.domain || registrableHost(payload.sourceUrl);
          if (duplicateDomain) {
            const existing = await this.leads.findOne({
              where: { domain: duplicateDomain },
            });
            if (existing) {
              return {
                modelOutput: {
                  stored: false,
                  duplicate: true,
                  leadId: existing.id,
                },
              };
            }
          }

          const persisted = await ctx.input.persistLead(payload);
          if (!persisted.persisted) {
            return {
              modelOutput: {
                stored: false,
                reason: 'rejected_by_filters',
              },
            };
          }

          return {
            modelOutput: {
              leadId: persisted.leadId,
            },
            final: {
              outcome: AgentRunOutcome.EMAIL_FOUND,
              persisted: true,
              leadId: persisted.leadId,
              score: persisted.score,
            },
          };
        }

        case 'mark_skip': {
          const reason =
            String(args.reason ?? 'agent_exhausted').trim() ||
            'agent_exhausted';
          const url =
            String(args.url ?? ctx.input.companyUrl).trim() ||
            ctx.input.companyUrl;
          const outcome =
            reason === 'duplicate'
              ? AgentRunOutcome.DUPLICATE
              : AgentRunOutcome.SKIPPED;
          return {
            modelOutput: {
              skipped: true,
              url,
              reason,
            },
            final: {
              outcome,
              persisted: false,
              skippedReason: reason,
            },
          };
        }

        case 'find_page': {
          const domainArg = String(args.domain ?? '').trim();
          const host =
            domainArg.replace(/^https?:\/\//i, '').replace(/\/.*/g, '') ||
            registrableHost(ctx.input.companyUrl);
          const pageType = String(args.pageType ?? 'contact').toLowerCase();

          const candidates = this.pageTypeCandidates(host, pageType);
          for (const candidate of candidates) {
            try {
              const page = await this.fetchPage(
                candidate,
                ctx.input.companyUrl,
                ctx.pageCache,
              );
              if (page.text.length > 0) {
                return {
                  modelOutput: {
                    url: page.url,
                  },
                };
              }
            } catch {
              // Keep probing next candidate URL.
            }
          }

          return {
            modelOutput: {
              url: null,
            },
          };
        }

        default:
          return {
            modelOutput: {
              error: `unknown_tool:${toolName}`,
            },
          };
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        modelOutput: {
          error: message,
        },
      };
    }
  }

  private async fetchPage(
    url: string,
    companyUrl: string,
    pageCache: Map<string, CachedPage>,
  ): Promise<CachedPage> {
    const normalized = this.normalizeToolUrl(url, companyUrl);
    if (!normalized) throw new Error('invalid_url');
    if (!sameRegistrableDomain(normalized, companyUrl))
      throw new Error('cross_domain_blocked');

    const cached = pageCache.get(normalized);
    if (cached) return cached;

    if (!(await this.scraper.isUrlAllowedByRobots(normalized))) {
      throw new Error('robots_disallow');
    }

    await this.scraper.perDomainDelay();
    let res: Response;
    try {
      res = await this.fetchWithRetry(
        normalized,
        {
          headers: {
            'User-Agent': this.scraper.getUserAgent(),
          },
          redirect: 'follow',
          signal: AbortSignal.timeout(12_000),
        },
        2,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(`network_fetch_failed:${message}`);
    }

    if (!res.ok) {
      throw new Error(`http_${res.status}`);
    }

    const pageUrl = res.url || normalized;
    if (!sameRegistrableDomain(pageUrl, companyUrl))
      throw new Error('redirected_cross_domain');

    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
    if (
      !contentType.includes('text/html') &&
      !contentType.includes('text/plain')
    ) {
      throw new Error('unsupported_content_type');
    }

    const raw = await res.text();
    const siteRoot = `${new URL(pageUrl).protocol}//${new URL(pageUrl).hostname}/`;
    const parsed = parseHtmlPage(raw, pageUrl, siteRoot);
    const $ = load(raw);

    const linkRecords: CachedLink[] = [];
    $('a[href]').each((_, el) => {
      const hrefRaw = $(el).attr('href');
      const href = normalizeHref(pageUrl, hrefRaw);
      if (!href) return;
      if (!sameRegistrableDomain(href, siteRoot)) return;
      const text = ($(el).text() || $(el).attr('aria-label') || '')
        .replace(/\s+/g, ' ')
        .trim();
      linkRecords.push({ href, text: text.slice(0, 180) });
    });

    const dedupLinks = Array.from(
      new Set(linkRecords.map((l) => l.href)),
    ).slice(0, 60);
    const bodyText = contentType.includes('text/plain')
      ? raw
      : $('body').text().replace(/\s+/g, ' ').trim();
    const text = [parsed.description, bodyText]
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 8000);

    const page: CachedPage = {
      url: pageUrl,
      text,
      links: dedupLinks,
      linkRecords,
    };

    pageCache.set(normalized, page);
    if (page.url !== normalized) {
      pageCache.set(page.url, page);
    }
    return page;
  }

  private scoreLinkHint(link: CachedLink, hint: string): number {
    if (!hint) return 0;
    const target = `${link.href} ${link.text}`.toLowerCase();
    if (target.includes(hint)) return 100;

    const hintParts = hint
      .split(/[^a-z0-9]+/i)
      .map((p) => p.trim())
      .filter((p) => p.length >= 3);
    if (!hintParts.length) return 0;

    let score = 0;
    for (const part of hintParts) {
      if (target.includes(part)) score += 25;
    }
    if (/(contact|get in touch|reach|support|team|about|hello)/i.test(target)) {
      score += 10;
    }
    return score;
  }

  private pageTypeCandidates(host: string, pageType: string): string[] {
    if (!host) return [];

    const byType: Record<string, string[]> = {
      contact: [
        '/contact',
        '/contact-us',
        '/get-in-touch',
        '/reach-us',
        '/hello',
      ],
      team: ['/team', '/our-team', '/about/team', '/people'],
      about: ['/about', '/about-us', '/company', '/who-we-are'],
    };

    const paths = byType[pageType] ?? byType.contact;
    return paths.map((path) => `https://${host}${path}`);
  }

  private buildPayloadFromToolData(
    data: Record<string, unknown>,
    input: AgentRunExecutionInput,
  ): WebsiteLeadPayload {
    const sourceUrl =
      this.normalizeToolUrl(
        String(data.sourceUrl ?? input.companyUrl),
        input.companyUrl,
      ) ?? input.companyUrl;
    const domainInput = String(data.domain ?? '')
      .trim()
      .toLowerCase();
    const domain =
      domainInput || registrableHost(sourceUrl) || input.seed.domain || null;

    const fromArray = Array.isArray(data.emails)
      ? data.emails.map((v) => String(v).trim())
      : [];
    const fromSingle = String(data.email ?? '').trim();
    const emails = filterBusinessEmails([
      ...fromArray,
      ...(fromSingle ? [fromSingle] : []),
    ]);

    const companyName =
      String(data.companyName ?? input.seed.companyName ?? '').trim() ||
      input.seed.companyName;

    const contactUrl = data.contactUrl
      ? this.normalizeToolUrl(String(data.contactUrl), sourceUrl)
      : undefined;
    const consentBasisUrl = data.consentBasisUrl
      ? this.normalizeToolUrl(String(data.consentBasisUrl), sourceUrl)
      : sourceUrl;

    return {
      companyName,
      domain,
      emails,
      consentBasisUrl: consentBasisUrl ?? sourceUrl,
      contactUrl: contactUrl || undefined,
      sourceUrl,
      searchQuery: input.seed.searchQuery,
      initialSummary: String(
        data.summary ?? input.seed.initialSummary ?? '',
      ).slice(0, 800),
      location:
        String(data.location ?? input.seed.location ?? '').trim() || undefined,
      industry:
        String(data.industry ?? input.seed.industry ?? '').trim() || undefined,
      sourceType: input.sourceType,
    };
  }

  private normalizeToolUrl(value: string, baseUrl: string): string | null {
    try {
      const trimmed = value.trim();
      if (!trimmed) return null;
      const u = new URL(trimmed, baseUrl);
      u.hash = '';
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
      return u.href;
    } catch {
      return null;
    }
  }

  private async requestCompletion(
    messages: ChatMessage[],
    remainingMs: number,
  ): Promise<{
    content: string;
    toolCalls: ChatToolCall[];
    tokensUsed: number | null;
  }> {
    const models = Array.from(
      new Set(
        [this.model, this.backupModel].filter(
          (m) => String(m).trim().length > 0,
        ),
      ),
    );
    let parsed: any = {};
    let response: Response | null = null;
    let lastError: unknown = null;

    for (const [index, model] of models.entries()) {
      try {
        response = await this.fetchWithRetry(
          `${this.aiBaseUrl}/chat/completions`,
          {
            method: 'POST',
            headers: {
              ...(this.apiKey
                ? { Authorization: `Bearer ${this.apiKey}` }
                : {}),
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              model,
              messages,
              tools: this.toolDefinitions(),
              tool_choice: 'auto',
              temperature: 0.1,
              max_tokens: 800,
            }),
            signal: AbortSignal.timeout(
              Math.max(1_500, Math.min(remainingMs, 15_000)),
            ),
          },
          2,
        );

        const text = await response.text();
        parsed = parseJsonObject(text);
        if (!response.ok) {
          const parsedObj = asRecord(parsed);
          const parsedError = asRecord(parsedObj.error);
          const message = String(
            parsedError.message ??
              parsedObj.message ??
              `AI HTTP ${response.status}`,
          );
          throw new Error(message);
        }
        break;
      } catch (err) {
        lastError = err;
        response = null;
        if (index < models.length - 1) {
          const message = err instanceof Error ? err.message : String(err);
          this.logger.warn(
            `Tier 2 model ${model} failed, trying backup (${message})`,
          );
        }
      }
    }

    if (!response) {
      const message =
        lastError instanceof Error ? lastError.message : String(lastError);
      throw new Error(`ai_fetch_failed:${message}`);
    }

    const messageObj = asRecord(parsed?.choices?.[0]?.message);
    const content =
      typeof messageObj.content === 'string' ? messageObj.content : '';
    const rawToolCalls = Array.isArray(messageObj.tool_calls)
      ? messageObj.tool_calls
      : [];
    const toolCalls = rawToolCalls
      .map((row) => asRecord(row))
      .map((row) => {
        const fn = asRecord(row.function);
        const id = String(row.id ?? '').trim();
        const name = String(fn.name ?? '').trim();
        const args = String(fn.arguments ?? '{}');
        if (!id || !name) return null;
        return {
          id,
          type: 'function' as const,
          function: {
            name,
            arguments: args,
          },
        };
      })
      .filter((call): call is ChatToolCall => !!call);

    const tokensFromHeaders = this.extractTokenUsageFromHeaders(
      response.headers,
    );
    const usageObject = asRecord(parsed.usage);
    const usageFromBody = asInt(usageObject.total_tokens);

    return {
      content,
      toolCalls,
      tokensUsed: tokensFromHeaders ?? usageFromBody,
    };
  }

  private async fetchWithRetry(
    url: string,
    init: RequestInit,
    attempts = 2,
  ): Promise<Response> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        return await fetch(url, init);
      } catch (err) {
        lastError = err;
        if (attempt < attempts) {
          const backoffMs = 200 * attempt;
          await new Promise((resolve) => setTimeout(resolve, backoffMs));
        }
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  private extractTokenUsageFromHeaders(headers: Headers): number | null {
    const direct = asInt(headers.get('x-openrouter-total-tokens'));
    if (direct != null) return direct;

    const usageHeader = headers.get('x-openrouter-usage');
    if (!usageHeader) return null;

    const parsed = parseJsonObject(usageHeader);
    const total = asInt(parsed.total_tokens);
    if (total != null) return total;
    const prompt = asInt(parsed.prompt_tokens) ?? 0;
    const completion = asInt(parsed.completion_tokens) ?? 0;
    const sum = prompt + completion;
    return sum > 0 ? sum : null;
  }

  private toolDefinitions(): Array<Record<string, unknown>> {
    return [
      {
        type: 'function',
        function: {
          name: 'fetch_page',
          description: 'Fetch and read a page from the target company domain.',
          parameters: {
            type: 'object',
            properties: {
              url: { type: 'string' },
            },
            required: ['url'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'extract_emails',
          description: 'Extract business emails from text.',
          parameters: {
            type: 'object',
            properties: {
              text: { type: 'string' },
            },
            required: ['text'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'follow_link',
          description: 'Follow a specific link by hint from a page.',
          parameters: {
            type: 'object',
            properties: {
              baseUrl: { type: 'string' },
              linkHint: { type: 'string' },
            },
            required: ['baseUrl', 'linkHint'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'check_duplicate',
          description:
            'Check whether the domain already exists in the leads table.',
          parameters: {
            type: 'object',
            properties: {
              domain: { type: 'string' },
            },
            required: ['domain'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'store_lead',
          description:
            'Store a found lead using company details and at least one business email.',
          parameters: {
            type: 'object',
            properties: {
              data: {
                type: 'object',
                properties: {
                  companyName: { type: 'string' },
                  email: { type: 'string' },
                  emails: { type: 'array', items: { type: 'string' } },
                  sourceUrl: { type: 'string' },
                  domain: { type: 'string' },
                  contactUrl: { type: 'string' },
                  consentBasisUrl: { type: 'string' },
                  location: { type: 'string' },
                  industry: { type: 'string' },
                  summary: { type: 'string' },
                },
                required: ['companyName'],
              },
            },
            required: ['data'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'mark_skip',
          description: 'Skip this company and provide a reason.',
          parameters: {
            type: 'object',
            properties: {
              url: { type: 'string' },
              reason: { type: 'string' },
            },
            required: ['url', 'reason'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'find_page',
          description:
            'Find likely page URLs (contact/team/about) on the target domain.',
          parameters: {
            type: 'object',
            properties: {
              domain: { type: 'string' },
              pageType: {
                type: 'string',
                enum: ['contact', 'team', 'about'],
              },
            },
            required: ['domain', 'pageType'],
          },
        },
      },
    ];
  }

  private async acquireSlot(): Promise<() => void> {
    while (this.activeRuns >= this.maxConcurrentRuns) {
      await delay(50);
    }
    this.activeRuns += 1;
    return () => {
      this.activeRuns = Math.max(0, this.activeRuns - 1);
    };
  }

  private logSafe(value: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [key, raw] of Object.entries(value)) {
      if (typeof raw === 'string') {
        out[key] = raw.length > 1200 ? `${raw.slice(0, 1200)}...` : raw;
        continue;
      }
      if (Array.isArray(raw)) {
        out[key] = raw.slice(0, 30);
        continue;
      }
      out[key] = raw;
    }
    return out;
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function parseJsonObject(value: string): Record<string, any> {
  try {
    const parsed = JSON.parse(value);
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, any>;
    }
    return {};
  } catch {
    return {};
  }
}

function asInt(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value))
    return Math.trunc(value);
  if (typeof value === 'string') {
    const n = Number.parseInt(value, 10);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function clampInt(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  const num = asInt(value);
  if (num == null) return fallback;
  return Math.max(min, Math.min(max, num));
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
