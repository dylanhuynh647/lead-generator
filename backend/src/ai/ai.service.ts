import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'crypto';
import OpenAI from 'openai';
import Redis from 'ioredis';
import { ProductProfile } from '../entities/product-profile.entity';
import { QuerySourceType } from '../entities/enums';
import {
  resolveAiBackupModel,
  resolveAiBaseUrl,
  resolveAiModel,
  resolveOpenRouterApiKey,
} from './ai.config';

export type EnrichmentResult = {
  industry: string;
  summary: string;
  score: number;
  poorFitSignals: string[];
};

export type EnrichmentInput = {
  companyName: string;
  descriptionSnippet?: string;
  location?: string;
  industry?: string;
  contactUrl?: string;
  emails?: string[];
  employeeCount?: number;
};

export type TargetingSuggestion = {
  description: string;
  categories: string[];
  industries: string[];
  keywords: string[];
  queries: string[];
};

export type DomainSuggestion = {
  domains: string[];
};

export type EmailDraftInput = {
  leadId: string;
  companyName: string;
  productName?: string | null;
  industry?: string | null;
  location?: string | null;
  summary?: string | null;
  emails: string[];
};

export type EmailDraftOutput = {
  leadId: string;
  subject: string;
  body: string;
  recipients: string[];
};

export type EmailComplianceProfile = {
  senderName: string;
  senderTitle: string;
  companyName: string;
  senderEmail: string;
  phone: string;
  website: string;
  postalAddress: string;
  catalogueUrl: string;
  bookCallUrl: string;
  unsubscribeUrl: string;
  unsubscribeText: string;
};

export type BuyerPersona = {
  id: string;
  name: string;
  businessType: string;
  reasoning: string;
};

export type PersonaQuerySet = {
  id: string;
  queries: {
    googleSearch: string[];
    openWeb: string[];
    directories: string[];
  };
};

export type QueryGenerationMode = 'standard' | 'extended';

type QueryGenerationConfig = {
  googleSearchCount: number;
  openWebCount: number;
  directoriesCount: number;
};

type EnrichmentBatchConfig = {
  batchSize: number;
  maxContextChars: number;
  maxTokens: number;
  timeoutMs: number;
};

type ProductFamily = 'apparel' | 'software' | 'services' | 'general';

function clampInt(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);
  private readonly client: any;
  private readonly redis: any | null;
  private readonly model: string;
  private readonly backupModel: string;
  private readonly requestTimeoutMs: number;
  private readonly requestMinIntervalMs: number;
  private readonly retryMaxAttempts: number;
  private readonly retryBaseDelayMs: number;
  private readonly retryMaxDelayMs: number;
  private readonly textMaxTokens: number;
  private readonly systemMaxTokens: number;
  private readonly personaTimeoutMs: number;
  private readonly personaRetryMaxAttempts: number;
  private readonly queryTimeoutMs: number;
  private readonly generationAlignmentMaxAttempts: number;
  private readonly enrichmentBatchConfig: EnrichmentBatchConfig;
  private readonly responseCacheTtlMs: number;
  private readonly responseCacheMaxEntries: number;
  private readonly redisCacheEnabled: boolean;
  private readonly redisCachePrefix: string;
  private readonly personaResultCacheTtlMs: number;
  private readonly personaRateLimitCooldownMs: number;
  private readonly responseCache = new Map<
    string,
    { value: string; expiresAt: number }
  >();
  private readonly inFlightResponses = new Map<string, Promise<string>>();
  private readonly personaResultCache = new Map<
    string,
    { value: BuyerPersona[]; expiresAt: number }
  >();
  private readonly inFlightPersonaResults = new Map<
    string,
    Promise<BuyerPersona[]>
  >();
  private personaRateLimitOpenUntil = 0;
  private requestLane: Promise<void> = Promise.resolve();
  private nextRequestAt = 0;
  private readonly stats = {
    cacheHitMemory: 0,
    cacheHitRedis: 0,
    cacheMiss: 0,
    cacheWriteMemory: 0,
    cacheWriteRedis: 0,
    requestLaneWaits: 0,
    retriesAttempted: 0,
    retriesSucceeded: 0,
    requestsSucceeded: 0,
    requestsFailed: 0,
    enrichmentBatchesRequested: 0,
    enrichmentBatchesFailed: 0,
    enrichmentRowsModelAssisted: 0,
    enrichmentRowsFallback: 0,
    enrichmentRowsDeduplicated: 0,
  };

  constructor(private readonly config: ConfigService) {
    const key = resolveOpenRouterApiKey(this.config);
    const baseURL = resolveAiBaseUrl(this.config);

    this.model = resolveAiModel(this.config);
    this.backupModel = resolveAiBackupModel(this.config);
    this.requestTimeoutMs = clampInt(
      this.config.get('AI_TIMEOUT_MS'),
      45_000,
      5_000,
      180_000,
    );
    this.requestMinIntervalMs = clampInt(
      this.config.get('AI_REQUEST_MIN_INTERVAL_MS'),
      3_000,
      0,
      60_000,
    );
    this.retryMaxAttempts = clampInt(
      this.config.get('AI_RETRY_MAX_ATTEMPTS'),
      4,
      1,
      8,
    );
    this.retryBaseDelayMs = clampInt(
      this.config.get('AI_RETRY_BASE_DELAY_MS'),
      1_500,
      100,
      30_000,
    );
    this.retryMaxDelayMs = clampInt(
      this.config.get('AI_RETRY_MAX_DELAY_MS'),
      20_000,
      300,
      60_000,
    );
    this.personaTimeoutMs = clampInt(
      this.config.get('AI_PERSONA_TIMEOUT_MS'),
      12_000,
      3_000,
      this.requestTimeoutMs,
    );
    this.personaRetryMaxAttempts = clampInt(
      this.config.get('AI_PERSONA_RETRY_MAX_ATTEMPTS'),
      2,
      1,
      4,
    );
    this.queryTimeoutMs = clampInt(
      this.config.get('AI_QUERY_TIMEOUT_MS'),
      15_000,
      3_000,
      this.requestTimeoutMs,
    );
    this.generationAlignmentMaxAttempts = clampInt(
      this.config.get('AI_GENERATION_ALIGNMENT_MAX_ATTEMPTS'),
      3,
      1,
      5,
    );
    this.textMaxTokens = clampInt(
      this.config.get('AI_MAX_TOKENS_TEXT'),
      256,
      64,
      1024,
    );
    this.systemMaxTokens = clampInt(
      this.config.get('AI_MAX_TOKENS_SYSTEM'),
      512,
      128,
      2048,
    );
    this.enrichmentBatchConfig = {
      batchSize: clampInt(
        this.config.get('AI_ENRICHMENT_BATCH_SIZE'),
        6,
        1,
        50,
      ),
      maxContextChars: clampInt(
        this.config.get('AI_ENRICHMENT_MAX_CONTEXT_CHARS'),
        900,
        120,
        4_000,
      ),
      maxTokens: clampInt(
        this.config.get('AI_ENRICHMENT_MAX_TOKENS'),
        Math.min(this.systemMaxTokens, 900),
        256,
        this.systemMaxTokens,
      ),
      timeoutMs: clampInt(
        this.config.get('AI_ENRICHMENT_TIMEOUT_MS'),
        this.queryTimeoutMs,
        3_000,
        this.requestTimeoutMs,
      ),
    };
    this.responseCacheTtlMs = clampInt(
      this.config.get('AI_RESPONSE_CACHE_TTL_MS'),
      300_000,
      0,
      3_600_000,
    );
    this.responseCacheMaxEntries = clampInt(
      this.config.get('AI_RESPONSE_CACHE_MAX_ENTRIES'),
      200,
      10,
      5_000,
    );
    this.personaResultCacheTtlMs = clampInt(
      this.config.get('AI_PERSONA_CACHE_TTL_MS'),
      900_000,
      0,
      86_400_000,
    );
    this.personaRateLimitCooldownMs = clampInt(
      this.config.get('AI_PERSONA_RATE_LIMIT_COOLDOWN_MS'),
      60_000,
      5_000,
      600_000,
    );
    this.redisCacheEnabled =
      String(this.config.get('AI_CACHE_REDIS_ENABLED') ?? 'true') !== 'false';
    this.redisCachePrefix =
      String(
        this.config.get('AI_CACHE_REDIS_PREFIX') ?? 'ai:cache:v1',
      ).trim() || 'ai:cache:v1';
    const redisUrl = String(this.config.get('REDIS_URL') ?? '').trim();
    this.redis =
      this.redisCacheEnabled && redisUrl
        ? new Redis(redisUrl, {
            maxRetriesPerRequest: 1,
            enableReadyCheck: false,
            lazyConnect: true,
          })
        : null;
    this.client = key
      ? new OpenAI({
          apiKey: key,
          baseURL,
          timeout: this.requestTimeoutMs,
        })
      : null;

    this.logger.log(
      `AI client configured for model ${this.model} via ${baseURL} (backup=${this.backupModel}, timeout=${this.requestTimeoutMs}ms, minInterval=${this.requestMinIntervalMs}ms, retries=${this.retryMaxAttempts}, personaTimeout=${this.personaTimeoutMs}ms, queryTimeout=${this.queryTimeoutMs}ms, enrichmentBatch=${this.enrichmentBatchConfig.batchSize}, enrichmentContext=${this.enrichmentBatchConfig.maxContextChars}, maxTokens=${this.textMaxTokens}/${this.systemMaxTokens}, cacheTtl=${this.responseCacheTtlMs}ms, cacheMax=${this.responseCacheMaxEntries}, redisCache=${this.redis ? 'on' : 'off'}, enabled=${this.client ? 'yes' : 'no'})`,
    );
  }

  private buildResponseCacheKey(parts: string[]): string {
    const stable = parts.join('||');
    return createHash('sha256').update(stable).digest('hex');
  }

  private redisKey(key: string): string {
    return `${this.redisCachePrefix}:${key}`;
  }

  private async getCachedResponse(key: string): Promise<string | null> {
    if (this.responseCacheTtlMs <= 0) return null;

    const entry = this.responseCache.get(key);
    if (entry) {
      if (entry.expiresAt <= Date.now()) {
        this.responseCache.delete(key);
      } else {
        this.stats.cacheHitMemory += 1;
        return entry.value;
      }
    }

    if (!this.redis) {
      this.stats.cacheMiss += 1;
      return null;
    }

    try {
      const value = await this.redis.get(this.redisKey(key));
      if (!value) {
        this.stats.cacheMiss += 1;
        return null;
      }

      this.setCachedResponseMemoryOnly(key, value);
      this.stats.cacheHitRedis += 1;
      return value;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(`AI cache read failed (redis): ${message}`);
      this.stats.cacheMiss += 1;
      return null;
    }
  }

  private setCachedResponseMemoryOnly(key: string, value: string): void {
    if (this.responseCacheTtlMs <= 0) return;
    while (this.responseCache.size >= this.responseCacheMaxEntries) {
      const oldestKey = this.responseCache.keys().next().value as
        | string
        | undefined;
      if (!oldestKey) break;
      this.responseCache.delete(oldestKey);
    }
    this.responseCache.set(key, {
      value,
      expiresAt: Date.now() + this.responseCacheTtlMs,
    });
    this.stats.cacheWriteMemory += 1;
  }

  private async setCachedResponse(key: string, value: string): Promise<void> {
    this.setCachedResponseMemoryOnly(key, value);

    if (!this.redis || this.responseCacheTtlMs <= 0) return;

    try {
      await this.redis.set(
        this.redisKey(key),
        value,
        'PX',
        this.responseCacheTtlMs,
      );
      this.stats.cacheWriteRedis += 1;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(`AI cache write failed (redis): ${message}`);
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
  }

  private async waitForSpacingSlot(): Promise<void> {
    if (this.requestMinIntervalMs <= 0) return;
    const waitMs = Math.max(0, this.nextRequestAt - Date.now());
    if (waitMs > 0) {
      this.stats.requestLaneWaits += 1;
      await this.sleep(waitMs);
    }
    this.nextRequestAt = Date.now() + this.requestMinIntervalMs;
  }

  // Serialize outbound AI calls to avoid rate-limit burst behavior.
  private async runInRequestLane<T>(fn: () => Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      await this.waitForSpacingSlot();
      return fn();
    };

    const current = this.requestLane.then(run, run);
    this.requestLane = current.then(
      () => undefined,
      () => undefined,
    );

    return current;
  }

  private errorStatusCode(err: unknown): number | undefined {
    const asAny = err as any;
    const direct = Number(asAny?.status ?? asAny?.statusCode);
    if (Number.isFinite(direct)) return direct;

    const nested = Number(asAny?.response?.status ?? asAny?.cause?.status);
    if (Number.isFinite(nested)) return nested;

    return undefined;
  }

  private isRetriableAiError(err: unknown): boolean {
    const status = this.errorStatusCode(err);
    if (status === 429) return true;
    if (status != null && status >= 500) return true;

    const message = (
      err instanceof Error ? err.message : String(err)
    ).toLowerCase();
    return (
      message.includes('rate limit') ||
      message.includes('429') ||
      message.includes('timed out') ||
      message.includes('timeout') ||
      message.includes('econnreset') ||
      message.includes('socket hang up') ||
      message.includes('temporarily unavailable')
    );
  }

  private async callWithRetryAndBackoff<T>(
    context: string,
    fn: () => Promise<T>,
    maxAttempts = this.retryMaxAttempts,
  ): Promise<T> {
    let lastError: unknown = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const value = await this.runInRequestLane(fn);
        this.stats.requestsSucceeded += 1;
        if (attempt > 1) {
          this.stats.retriesSucceeded += 1;
        }
        return value;
      } catch (err) {
        lastError = err;
        const retriable = this.isRetriableAiError(err);
        if (!retriable || attempt >= maxAttempts) {
          break;
        }

        this.stats.retriesAttempted += 1;
        const jitter = Math.floor(Math.random() * 120);
        const delay = Math.min(
          this.retryMaxDelayMs,
          this.retryBaseDelayMs * 2 ** (attempt - 1) + jitter,
        );
        const message = err instanceof Error ? err.message : String(err);
        this.logger.warn(
          `AI request retry ${attempt}/${maxAttempts} for ${context} after ${delay}ms (${message})`,
        );
        await this.sleep(delay);
      }
    }

    this.stats.requestsFailed += 1;
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  getRuntimeHealth(): Record<string, unknown> {
    return {
      model: this.model,
      backupModel: this.backupModel,
      providerConfigured: !!this.client,
      redisCacheEnabled: !!this.redis,
      request: {
        timeoutMs: this.requestTimeoutMs,
        minIntervalMs: this.requestMinIntervalMs,
        retryMaxAttempts: this.retryMaxAttempts,
        retryBaseDelayMs: this.retryBaseDelayMs,
        retryMaxDelayMs: this.retryMaxDelayMs,
        enrichmentBatchSize: this.enrichmentBatchConfig.batchSize,
        enrichmentMaxContextChars: this.enrichmentBatchConfig.maxContextChars,
        enrichmentMaxTokens: this.enrichmentBatchConfig.maxTokens,
        enrichmentTimeoutMs: this.enrichmentBatchConfig.timeoutMs,
      },
      cache: {
        ttlMs: this.responseCacheTtlMs,
        maxEntries: this.responseCacheMaxEntries,
        memoryEntries: this.responseCache.size,
      },
      counters: this.stats,
      lane: {
        nextRequestInMs: Math.max(0, this.nextRequestAt - Date.now()),
      },
    };
  }

  private async getOrCreateCachedResponse(
    key: string,
    factory: () => Promise<string>,
  ): Promise<string> {
    const cached = await this.getCachedResponse(key);
    if (cached !== null) return cached;

    const inFlight = this.inFlightResponses.get(key);
    if (inFlight) return inFlight;

    const pending = factory().then(async (value) => {
      await this.setCachedResponse(key, value);
      return value;
    });

    this.inFlightResponses.set(key, pending);
    try {
      return await pending;
    } finally {
      this.inFlightResponses.delete(key);
    }
  }

  private normalizePersonaCacheValue(value: string): string {
    return value.toLowerCase().replace(/\s+/g, ' ').trim();
  }

  private buildPersonaCacheKey(
    productName: string,
    productCategory: string,
    region: string,
    supplierCompanyName?: string,
  ): string {
    return [
      this.normalizePersonaCacheValue(productName),
      this.normalizePersonaCacheValue(productCategory),
      this.normalizePersonaCacheValue(region),
      this.normalizePersonaCacheValue(supplierCompanyName ?? ''),
    ].join('||');
  }

  private clonePersonas(personas: BuyerPersona[]): BuyerPersona[] {
    return personas.map((persona) => ({ ...persona }));
  }

  private getCachedPersonas(key: string): BuyerPersona[] | null {
    if (this.personaResultCacheTtlMs <= 0) return null;
    const cached = this.personaResultCache.get(key);
    if (!cached) return null;
    if (cached.expiresAt <= Date.now()) {
      this.personaResultCache.delete(key);
      return null;
    }
    return this.clonePersonas(cached.value);
  }

  private setCachedPersonas(
    key: string,
    personas: BuyerPersona[],
    ttlMs = this.personaResultCacheTtlMs,
  ): void {
    if (ttlMs <= 0) return;
    this.personaResultCache.set(key, {
      value: this.clonePersonas(personas),
      expiresAt: Date.now() + ttlMs,
    });
  }

  private buildCompletionRequest(
    messages: Array<{ role: 'system' | 'user'; content: string }>,
    maxTokens: number,
    model: string,
  ): Record<string, unknown> {
    return {
      model,
      max_tokens: maxTokens,
      temperature: 0.2,
      messages,
    };
  }

  private completionText(completion: any): string {
    const message = completion?.choices?.[0]?.message;

    const content = message?.content;
    if (typeof content === 'string' && content.trim().length > 0) {
      return content.trim();
    }

    if (Array.isArray(content)) {
      const text = content
        .map((part) => {
          if (typeof part === 'string') return part;
          if (part && typeof part.text === 'string') return part.text;
          return '';
        })
        .join('')
        .trim();
      if (text.length > 0) return text;
    }

    const reasoning = message?.reasoning;
    if (typeof reasoning === 'string' && reasoning.trim().length > 0) {
      return reasoning.trim();
    }

    throw new Error('Unexpected response format from AI provider');
  }

  private withTimeout<T>(
    promise: Promise<T>,
    ms: number,
    context: string,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`${context} timed out after ${ms}ms`));
      }, ms);

      promise
        .then((value) => {
          clearTimeout(timer);
          resolve(value);
        })
        .catch((err) => {
          clearTimeout(timer);
          reject(err);
        });
    });
  }

  private async createCompletionWithModelFallback(
    messages: Array<{ role: 'system' | 'user'; content: string }>,
    maxTokens: number,
    timeoutMs: number,
    context: string,
    retryMaxAttemptsOverride?: number,
  ): Promise<any> {
    if (!this.client) {
      throw new Error('AI provider is not configured');
    }

    const models = Array.from(
      new Set(
        [this.model, this.backupModel].filter(
          (m) => String(m).trim().length > 0,
        ),
      ),
    );
    let lastError: unknown = null;

    for (const [index, model] of models.entries()) {
      try {
        return await this.callWithRetryAndBackoff(
          `${context}_${model}`,
          () =>
            this.withTimeout(
              this.client.chat.completions.create(
                this.buildCompletionRequest(messages, maxTokens, model),
              ),
              timeoutMs,
              `${context}_${model}`,
            ),
          retryMaxAttemptsOverride,
        );
      } catch (err) {
        lastError = err;
        if (index < models.length - 1) {
          const message = err instanceof Error ? err.message : String(err);
          this.logger.warn(
            `AI request failed on model ${model}; retrying backup model (${message})`,
          );
        }
      }
    }

    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  private async generateText(prompt: string): Promise<string> {
    const cacheKey = this.buildResponseCacheKey([
      'text',
      String(this.textMaxTokens),
      prompt,
    ]);
    return this.getOrCreateCachedResponse(cacheKey, async () => {
      try {
        const completion = await this.createCompletionWithModelFallback(
          [
            {
              role: 'user',
              content: prompt,
            },
          ],
          this.textMaxTokens,
          this.requestTimeoutMs,
          'ai_generate_text',
        );
        return this.completionText(completion);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        throw new Error(`AI provider error: ${message}`);
      }
    });
  }

  private async generateTextWithSystem(
    systemPrompt: string,
    userPrompt: string,
    maxTokens = 1400,
    timeoutMs?: number,
    retryMaxAttemptsOverride?: number,
  ): Promise<string> {
    const effectiveMaxTokens = Math.min(maxTokens, this.systemMaxTokens);
    const cacheKey = this.buildResponseCacheKey([
      'system',
      String(effectiveMaxTokens),
      systemPrompt,
      userPrompt,
    ]);

    return this.getOrCreateCachedResponse(cacheKey, async () => {
      try {
        const completion = await this.createCompletionWithModelFallback(
          [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          effectiveMaxTokens,
          timeoutMs ?? this.requestTimeoutMs,
          'ai_generate_text_with_system',
          retryMaxAttemptsOverride,
        );
        return this.completionText(completion);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        throw new Error(`AI provider error: ${message}`);
      }
    });
  }

  private normalize(items: string[], max: number): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of items) {
      const v = String(raw ?? '').trim();
      if (!v) continue;
      const key = v.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(v);
      if (out.length >= max) break;
    }
    return out;
  }

  private detectProductFamily(productName: string): ProductFamily {
    const lc = productName.toLowerCase();
    if (
      /(t-?shirt|tee|shirt|button[- ]?up|blouse|hoodie|jacket|sweater|apparel|clothing|garment|textile|fabric|uniform|fashion)/i.test(
        lc,
      )
    ) {
      return 'apparel';
    }
    if (
      /(software|saas|platform|app|crm|crm|crm|ai|tool|dashboard|automation|api|system)/i.test(
        lc,
      )
    ) {
      return 'software';
    }
    if (/(service|consulting|agency|studio|firm|group|solutions?)/i.test(lc)) {
      return 'services';
    }
    return 'general';
  }

  private familyFallback(productName: string): TargetingSuggestion | null {
    const family = this.detectProductFamily(productName);
    if (family !== 'apparel') return null;

    const clean = productName.trim();
    const categories = [
      'Basic Apparel',
      'Value Clothing',
      'Private Label Apparel',
    ];
    const industries = [
      'mass market clothing retailers',
      'discount apparel chains',
      'big box retailers',
      'private label apparel buyers',
      'department stores',
      'general merchandise retailers',
      'value apparel wholesalers',
      'school uniform suppliers',
    ];
    const keywords = [
      clean,
      'basic clothing',
      'everyday apparel',
      'value apparel',
      'private label clothing',
      'mass market clothing',
      'retail apparel supplier',
      'wholesale clothing',
      'general clothing',
    ];
    const queries = this.normalize(
      [
        `${clean} wholesale buyers`,
        `${clean} basic clothing buyers`,
        `${clean} value apparel distributors`,
        `${clean} private label apparel buyers`,
        `${clean} discount clothing retailers`,
        `${clean} general merchandise apparel suppliers`,
      ],
      6,
    );

    return {
      description: `${clean} for mass-market clothing buyers, wholesalers, and retail channels.`,
      categories,
      industries,
      keywords,
      queries,
    };
  }

  private familyTargeting(productName: string): TargetingSuggestion | null {
    return this.familyFallback(productName);
  }

  private hasApparelSignal(values: string[]): boolean {
    return values.some((v) =>
      /(apparel|clothing|garment|fashion|shirt|t-?shirt|tee|uniform|textile|fabric|boutique|retail|wholesale)/i.test(
        v,
      ),
    );
  }

  private hasSoftwareFinanceSignal(values: string[]): boolean {
    return values.some((v) =>
      /(software|saas|tech|finance|fintech|accounting|bank|insurance|platform|ai|automation|crm|it services)/i.test(
        v,
      ),
    );
  }

  private countMatches(text: string, values: string[]): number {
    return values.reduce((count, raw) => {
      const value = String(raw ?? '')
        .trim()
        .toLowerCase();
      if (!value) return count;
      return text.includes(value) ? count + 1 : count;
    }, 0);
  }

  private scoreFit(
    raw: {
      companyName: string;
      descriptionSnippet?: string;
      location?: string;
    },
    profile: ProductProfile,
  ): number {
    const family = this.detectProductFamily(profile.productName);
    const text = [
      raw.companyName,
      raw.descriptionSnippet ?? '',
      raw.location ?? '',
    ]
      .join(' ')
      .toLowerCase();

    const keywordHits = this.countMatches(text, profile.fitKeywords);
    const industryHits = this.countMatches(text, profile.targetIndustries);
    const regionHits = this.countMatches(text, profile.targetRegions);
    const businessIntent =
      /\b(wholesale|bulk|distributor(s)?|reseller(s)?|supplier(s)?|procurement|purchasing|b2b|trade|dealer(s)?)\b/i.test(
        text,
      );
    const apparelSignal =
      /\b(apparel|clothing|garment|fashion|shirt|t-?shirt|tee|uniform|textile|fabric|boutique|retail)\b/i.test(
        text,
      );
    const softwareFinanceSignal =
      /\b(software|saas|tech|fintech|finance|accounting|bank|insurance|crm|it services|platform|automation|ai)\b/i.test(
        text,
      );

    let heuristicScore = 0;
    heuristicScore += Math.min(keywordHits, 3) * 18;
    heuristicScore += Math.min(industryHits, 2) * 14;
    heuristicScore += Math.min(regionHits, 2) * 6;
    if (businessIntent) heuristicScore += 12;

    if (keywordHits > 0 && (industryHits > 0 || businessIntent)) {
      heuristicScore = Math.max(heuristicScore, 50);
    }

    if (keywordHits > 1 && industryHits > 0) {
      heuristicScore = Math.max(heuristicScore, 65);
    }

    if (family === 'apparel') {
      if (apparelSignal) {
        heuristicScore += 18;
      }
      if (softwareFinanceSignal && !apparelSignal) {
        heuristicScore -= 40;
      }
      if (!apparelSignal && softwareFinanceSignal) {
        heuristicScore = Math.min(heuristicScore, 20);
      }
    }

    return Math.max(0, Math.min(100, heuristicScore));
  }

  private parseModelJson<T>(text: string): T {
    const attempts: string[] = [];
    const trimmed = text.trim();
    attempts.push(trimmed);

    // Common case: fenced code block.
    const unfenced = trimmed
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    if (unfenced !== trimmed) attempts.push(unfenced);

    // Extract the first JSON object from mixed text.
    const firstBrace = unfenced.indexOf('{');
    const lastBrace = unfenced.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      attempts.push(unfenced.slice(firstBrace, lastBrace + 1));
    }

    // Remove trailing commas that often break JSON parsing.
    const noTrailingComma = unfenced.replace(/,\s*([}\]])/g, '$1');
    if (noTrailingComma !== unfenced) attempts.push(noTrailingComma);

    // Normalize smart quotes and common unicode punctuation.
    const normalizedQuotes = noTrailingComma
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201C\u201D]/g, '"');
    if (normalizedQuotes !== noTrailingComma) attempts.push(normalizedQuotes);

    // Quote unquoted object keys when model emits JS-like objects.
    const quotedKeys = normalizedQuotes.replace(
      /([{,]\s*)([A-Za-z_][A-Za-z0-9_]*)(\s*:)/g,
      '$1"$2"$3',
    );
    if (quotedKeys !== normalizedQuotes) attempts.push(quotedKeys);

    // Convert single-quoted JSON-ish strings to valid JSON strings.
    const singleToDouble = quotedKeys
      .replace(/:\s*'([^'\\]*(?:\\.[^'\\]*)*)'/g, ': "$1"')
      .replace(/\[\s*'([^'\\]*(?:\\.[^'\\]*)*)'\s*\]/g, '["$1"]')
      .replace(/,\s*'([^'\\]*(?:\\.[^'\\]*)*)'/g, ', "$1"');
    if (singleToDouble !== quotedKeys) attempts.push(singleToDouble);

    for (const candidate of attempts) {
      try {
        return JSON.parse(candidate) as T;
      } catch {
        // Keep trying additional candidates.
      }
    }

    throw new Error('Unable to parse model JSON response');
  }

  async generatePersonasAndQueries(
    productName: string,
    productCategory: string,
    region: string,
    mode: QueryGenerationMode = 'standard',
    supplierCompanyName?: string,
  ): Promise<Array<BuyerPersona & PersonaQuerySet['queries']>> {
    return this.generatePersonaQuerySet(
      productName,
      productCategory,
      region,
      mode,
      supplierCompanyName,
    );
  }

  private keywordFallback(
    productName: string,
    maxQueries: number,
    preferredRegion?: string,
  ): TargetingSuggestion {
    const clean = productName.trim();
    const apparelFallback = this.familyFallback(clean);
    if (apparelFallback) {
      return {
        ...apparelFallback,
        queries: this.ensureQueryCount(
          apparelFallback.queries,
          clean,
          apparelFallback.categories,
          apparelFallback.industries,
          maxQueries,
          preferredRegion,
        ),
      };
    }

    const lc = clean.toLowerCase();

    const industries: string[] = [];
    const categories: string[] = [];
    const keywords: string[] = [clean, 'B2B'];

    const add = (arr: string[], ...vals: string[]) => arr.push(...vals);

    if (/(hr|hiring|recruit|resume|talent|ats)/i.test(lc)) {
      add(categories, 'HR Tech', 'Recruiting Software');
      add(
        industries,
        'staffing and recruiting',
        'human resources services',
        'enterprise software',
      );
      add(
        keywords,
        'talent acquisition',
        'candidate screening',
        'ATS workflow',
      );
    }
    if (/(sales|crm|pipeline|outbound|lead)/i.test(lc)) {
      add(categories, 'Sales Tech', 'CRM');
      add(
        industries,
        'professional services',
        'software and IT services',
        'marketing and advertising',
      );
      add(
        keywords,
        'pipeline management',
        'sales operations',
        'lead generation',
      );
    }
    if (/(fintech|payment|invoice|accounting|bookkeep|billing)/i.test(lc)) {
      add(categories, 'Fintech', 'Accounting Software');
      add(industries, 'financial services', 'accounting', 'insurance');
      add(keywords, 'payments', 'accounts receivable', 'financial operations');
    }
    if (/(health|clinic|medical|ehr|patient)/i.test(lc)) {
      add(categories, 'HealthTech', 'Clinical Operations Software');
      add(
        industries,
        'healthcare providers',
        'medical practices',
        'hospital systems',
      );
      add(
        keywords,
        'care operations',
        'patient workflow',
        'clinical efficiency',
      );
    }
    if (/(education|edtech|school|student|learning|lms)/i.test(lc)) {
      add(categories, 'EdTech', 'Learning Platform');
      add(
        industries,
        'higher education',
        'K-12 education',
        'training services',
      );
      add(
        keywords,
        'learning management',
        'student engagement',
        'course delivery',
      );
    }
    if (/(logistics|supply chain|warehouse|fleet|shipping)/i.test(lc)) {
      add(categories, 'Supply Chain Software', 'Logistics Tech');
      add(
        industries,
        'transportation and logistics',
        'warehousing',
        'manufacturing',
      );
      add(keywords, 'route optimization', 'inventory flow', 'fleet operations');
    }

    if (industries.length === 0) {
      add(categories, 'B2B SaaS');
      add(
        industries,
        'professional services',
        'software and IT services',
        'mid-market businesses',
      );
      add(keywords, 'operations', 'workflow automation');
    }

    const normalizedCategories = this.normalize(categories, 6);
    const normalizedIndustries = this.normalize(industries, 6);
    const normalizedKeywords = this.normalize(keywords, 8);

    const queryBase = normalizedCategories[0] ?? clean;
    const queries = this.normalize(
      [
        `${clean} wholesale buyers ${normalizedIndustries[0] ?? 'businesses'}`,
        `${queryBase} distributors and resellers`,
        `${clean} B2B procurement teams`,
        `${clean} bulk purchasing ${normalizedIndustries[1] ?? 'services'}`,
      ],
      Math.max(1, maxQueries),
    );

    return {
      description: `${clean} for teams that need faster workflows and measurable outcomes.`,
      categories: normalizedCategories,
      industries: normalizedIndustries,
      keywords: normalizedKeywords,
      queries: this.ensureQueryCount(
        queries,
        clean,
        normalizedCategories,
        normalizedIndustries,
        maxQueries,
        preferredRegion,
      ),
    };
  }

  private ensureQueryCount(
    queries: string[],
    productName: string,
    categories: string[],
    industries: string[],
    maxQueries: number,
    preferredRegion?: string,
  ): string[] {
    const target = Math.max(1, maxQueries);
    const region = preferredRegion?.trim() || '';
    const regionEscaped = region.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const hasRegion = (q: string): boolean =>
      !region ||
      new RegExp(`\\b${regionEscaped}\\b`, 'i').test(q) ||
      q.toLowerCase().includes(region.toLowerCase());
    const withRegion = (q: string): string => {
      const v = q.trim();
      if (!v) return v;
      return hasRegion(v) ? v : `${v} ${region}`.trim();
    };

    const out = this.normalize(queries.map(withRegion), target);
    const seeds = [
      `${productName} wholesale buyers ${region}`.trim(),
      `${productName} distributors ${region}`.trim(),
      `${productName} procurement teams ${region}`.trim(),
      `${categories[0] ?? productName} resellers ${region}`.trim(),
      `${industries[0] ?? 'B2B'} bulk purchasing ${region}`.trim(),
      `${productName} channel partners ${region}`.trim(),
      `${categories[1] ?? productName} trade suppliers ${region}`.trim(),
      `${industries[1] ?? 'businesses'} purchasing managers ${region}`.trim(),
    ];

    for (const q of seeds) {
      if (out.length >= target) break;
      const v = q.trim();
      if (!v) continue;
      if (out.some((existing) => existing.toLowerCase() === v.toLowerCase()))
        continue;
      out.push(v);
    }

    return out.slice(0, target);
  }

  private normalizePersonaId(rawId: string, index: number): string {
    const normalized = rawId
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_]/g, '');
    if (/^persona_\d+$/.test(normalized)) {
      const suffix = normalized.split('_')[1] ?? String(index + 1);
      return `persona_${suffix.padStart(3, '0')}`;
    }
    return `persona_${String(index + 1).padStart(3, '0')}`;
  }

  private toCleanWords(value: string): string[] {
    return value
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 2);
  }

  private dedupeWords(words: string[]): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const word of words) {
      const clean = word.trim();
      if (!clean) continue;
      if (seen.has(clean)) continue;
      seen.add(clean);
      out.push(clean);
    }
    return out;
  }

  private inferCategoryContext(
    productName: string,
    productCategory: string,
  ): string {
    const cleanCategory = productCategory.trim();
    const categoryWords = this.toCleanWords(cleanCategory).filter(
      (word) =>
        ![
          'general',
          'other',
          'misc',
          'miscellaneous',
          'unknown',
          'default',
          'product',
        ].includes(word),
    );
    if (categoryWords.length >= 2) {
      return categoryWords.slice(0, 3).join(' ');
    }

    const productWords = this.toCleanWords(productName).filter(
      (word) => !['model', 'series', 'edition', 'new'].includes(word),
    );
    if (categoryWords.length === 1 && productWords.length > 0) {
      return this.dedupeWords([categoryWords[0], ...productWords.slice(0, 2)])
        .slice(0, 3)
        .join(' ');
    }

    const family = this.detectProductFamily(
      `${productName} ${productCategory}`,
    );
    const anchor = productWords.slice(0, 2).join(' ').trim();
    if (family === 'software') {
      return `${anchor || 'business'} software solutions`;
    }
    if (family === 'services') {
      return `${anchor || 'business'} services`;
    }
    if (family === 'apparel') {
      return `${anchor || 'casual'} apparel`;
    }
    if (anchor) {
      return anchor;
    }

    return cleanCategory || productName.trim() || 'b2b products';
  }

  private extractCategoryAnchor(
    productName: string,
    productCategory: string,
  ): string {
    const fromCategory = this.toCleanWords(productCategory).filter(
      (w) =>
        !['basic', 'general', 'other', 'misc', 'miscellaneous'].includes(w),
    );
    if (fromCategory.length >= 1) {
      return fromCategory.slice(0, 2).join(' ');
    }
    const fromProduct = this.toCleanWords(productName).filter(
      (w) =>
        ![
          'mens',
          'womens',
          'women',
          'men',
          'button',
          'down',
          'pack',
          'size',
        ].includes(w),
    );
    return fromProduct.slice(0, 2).join(' ') || 'business';
  }

  private containsAny(text: string, words: string[]): boolean {
    return words.some((w) => text.includes(w));
  }

  private isUniformOrWorkwearProduct(
    productName: string,
    productCategory: string,
  ): boolean {
    const text = `${productName} ${productCategory}`.toLowerCase();
    return /(uniform|workwear|industrial|safety|hospitality uniform|corporate apparel|dress shirt|formalwear|formal wear)/i.test(
      text,
    );
  }

  private isGenericBusinessType(value: string): boolean {
    const v = value.trim().toLowerCase();
    if (!v) return true;
    if (v.length < 6) return true;
    return /^(buyers?|business(es)?|companies|customers?|procurement|purchasing|retail|wholesale)$/i.test(
      v,
    );
  }

  private mergeAiWithFallback(
    primary: string[],
    fallback: string[],
    max: number,
  ): string[] {
    const normalizedPrimary = this.normalize(primary, max);
    if (normalizedPrimary.length >= max) return normalizedPrimary.slice(0, max);
    const normalizedFallback = this.normalize(fallback, max);
    return this.normalize(
      [...normalizedPrimary, ...normalizedFallback],
      max,
    ).slice(0, max);
  }

  private refineBusinessType(
    persona: BuyerPersona,
    productName: string,
    productCategory: string,
  ): string {
    const family = this.detectProductFamily(
      `${productName} ${productCategory}`,
    );
    const combined =
      `${persona.name} ${persona.businessType} ${persona.reasoning}`.toLowerCase();
    const existing = persona.businessType.trim().toLowerCase();
    const anchor = this.extractCategoryAnchor(productName, productCategory);

    if (family === 'apparel') {
      if (!this.isGenericBusinessType(existing)) {
        return existing;
      }

      const workwearProduct = this.isUniformOrWorkwearProduct(
        productName,
        productCategory,
      );
      if (this.containsAny(combined, ['uniform', 'corporate']))
        return 'corporate uniform distributors';
      if (this.containsAny(combined, ['hospitality', 'hotel', 'restaurant']))
        return 'hospitality uniform suppliers';
      if (this.containsAny(combined, ['workwear', 'industrial', 'staffing']))
        return 'workwear distributors';
      if (this.containsAny(combined, ['private label', 'label', 'brand']))
        return 'private label apparel buyers';
      if (this.containsAny(combined, ['institution', 'school', 'government']))
        return 'institutional uniform procurement programs';
      if (this.containsAny(combined, ['retail', 'discount', 'value']))
        return 'value apparel retail buyers';
      if (this.containsAny(combined, ['import', 'export', 'trade']))
        return 'apparel import export traders';
      if (!workwearProduct) return `${anchor} casual apparel distributors`;
      return `${anchor} apparel distributors`;
    }

    if (family === 'software') {
      if (!this.isGenericBusinessType(existing)) {
        return existing;
      }
      if (this.containsAny(combined, ['reseller', 'partner', 'channel']))
        return 'software resellers and channel partners';
      if (
        this.containsAny(combined, ['consult', 'integrator', 'implementation'])
      )
        return 'systems integrators and implementation consultancies';
      if (this.containsAny(combined, ['it', 'managed', 'msp']))
        return 'managed service providers and it services firms';
      if (this.containsAny(combined, ['enterprise', 'procurement', 'buyer']))
        return 'enterprise software procurement teams';
      if (this.containsAny(combined, ['outsource', 'operations', 'service']))
        return 'outsourced operations service providers';
      if (/(software|saas|platform|technology|it services)/i.test(existing)) {
        return existing;
      }
      return `${anchor} software procurement teams`;
    }

    if (family === 'services') {
      if (!this.isGenericBusinessType(existing)) {
        return existing;
      }
      if (this.containsAny(combined, ['agency', 'consult']))
        return `${anchor} consulting buyers`;
      if (this.containsAny(combined, ['enterprise', 'procurement']))
        return `${anchor} enterprise procurement teams`;
      if (this.containsAny(combined, ['reseller', 'partner']))
        return `${anchor} reseller partners`;
      if (/(services|consulting|agency|outsourcing)/i.test(existing)) {
        return existing;
      }
      return `${anchor} service procurement teams`;
    }

    if (this.containsAny(combined, ['import', 'export', 'trade']))
      return `${anchor} import export traders`;
    if (this.containsAny(combined, ['private label', 'label', 'brand']))
      return `${anchor} private label buyers`;
    if (this.containsAny(combined, ['institution', 'school', 'government']))
      return `${anchor} institutional procurement programs`;
    if (this.containsAny(combined, ['retail', 'store', 'chain']))
      return `${anchor} retail buyers`;
    if (this.containsAny(combined, ['distributor', 'distribution']))
      return `${anchor} distributors`;
    if (this.containsAny(combined, ['wholesale', 'wholesaler']))
      return `${anchor} wholesalers`;

    return `${anchor} distributors`;
  }

  private refinePersonas(
    personas: BuyerPersona[],
    productName: string,
    productCategory: string,
  ): BuyerPersona[] {
    const seenBusinessTypes = new Set<string>();
    const refined: BuyerPersona[] = [];

    for (const [index, persona] of personas.entries()) {
      const businessType = this.refineBusinessType(
        persona,
        productName,
        productCategory,
      );
      const key = businessType.toLowerCase();
      if (seenBusinessTypes.has(key)) continue;
      seenBusinessTypes.add(key);
      refined.push({
        id: this.normalizePersonaId(persona.id, index),
        name: persona.name,
        businessType,
        reasoning: persona.reasoning,
      });
    }

    return refined;
  }

  private categoryAnchorWords(
    productName: string,
    productCategory: string,
  ): string[] {
    const stopWords = new Set([
      'with',
      'and',
      'for',
      'from',
      'your',
      'this',
      'that',
      'basic',
      'general',
      'product',
      'products',
      'solution',
      'solutions',
      'service',
      'services',
      'tools',
      'tool',
      'system',
      'systems',
      'platform',
      'platforms',
      'bundle',
      'bundles',
      'pack',
      'packs',
      'set',
      'sets',
    ]);

    return this.dedupeWords(
      this.toCleanWords(`${productName} ${productCategory}`).filter(
        (word) => word.length > 3 && !stopWords.has(word),
      ),
    ).slice(0, 8);
  }

  private hasWholesaleSignal(text: string): boolean {
    return /(wholesale|bulk|moq|minimum order|case pack|pallet|reorder|resell|resale|procurement|margin|assortment|turnover)/i.test(
      text,
    );
  }

  private looksTemplatedReasoning(reasoning: string): boolean {
    const normalized = reasoning.toLowerCase();
    if (normalized.length < 90) return true;
    return /(ideal buyer|good fit|high demand|buy in volume|broad demand|many businesses)/i.test(
      normalized,
    );
  }

  private forbiddenDriftTerms(
    productName: string,
    productCategory: string,
  ): string[] {
    const family = this.detectProductFamily(
      `${productName} ${productCategory}`,
    );
    if (family !== 'apparel') {
      return [
        'apparel',
        'clothing',
        'garment',
        'fashion',
        'streetwear',
        'hoodie',
        'uniform',
        'workwear',
      ];
    }

    if (!this.isUniformOrWorkwearProduct(productName, productCategory)) {
      return ['uniform', 'workwear', 'formalwear', 'formal', 'industrial'];
    }

    return [];
  }

  private firstForbiddenDriftTerm(
    text: string,
    forbiddenTerms: string[],
  ): string | null {
    const normalized = text.toLowerCase();
    for (const term of forbiddenTerms) {
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`\\b${escaped}\\b`, 'i').test(normalized)) {
        return term;
      }
    }
    return null;
  }

  private assessPersonaAlignment(
    personas: BuyerPersona[],
    productName: string,
    productCategory: string,
  ): { valid: boolean; feedback: string[] } {
    const feedback: string[] = [];
    if (personas.length < 3) {
      feedback.push(
        'Generate at least 3 distinct personas with non-overlapping buyer channels.',
      );
    }

    const forbiddenTerms = this.forbiddenDriftTerms(
      productName,
      productCategory,
    );
    const anchors = this.categoryAnchorWords(productName, productCategory);

    let anchoredCount = 0;
    let genericCount = 0;
    let wholesaleReasoningCount = 0;
    let productReasoningCount = 0;
    let templatedReasoningCount = 0;

    personas.forEach((persona, index) => {
      const text =
        `${persona.name} ${persona.businessType} ${persona.reasoning}`.toLowerCase();
      const reasoning = persona.reasoning.toLowerCase();
      const driftTerm = this.firstForbiddenDriftTerm(text, forbiddenTerms);
      if (driftTerm) {
        feedback.push(
          `Persona ${index + 1} drifts from product context via "${driftTerm}". Remove off-category channels.`,
        );
      }
      if (anchors.length > 0 && this.containsAny(text, anchors)) {
        anchoredCount += 1;
      }
      if (this.hasWholesaleSignal(reasoning)) {
        wholesaleReasoningCount += 1;
      }
      if (anchors.length === 0 || this.containsAny(reasoning, anchors)) {
        productReasoningCount += 1;
      }
      if (this.looksTemplatedReasoning(reasoning)) {
        templatedReasoningCount += 1;
      }
      if (this.isGenericBusinessType(persona.businessType)) {
        genericCount += 1;
      }
    });

    if (
      anchors.length > 0 &&
      anchoredCount < Math.max(2, Math.ceil(personas.length / 3))
    ) {
      feedback.push(
        'Persona business types do not reference enough product/category anchor terms.',
      );
    }
    if (genericCount > Math.floor(personas.length / 2)) {
      feedback.push(
        'Too many personas have generic businessType labels; make each channel specific.',
      );
    }
    if (wholesaleReasoningCount < Math.max(2, Math.ceil(personas.length / 2))) {
      feedback.push(
        'Reasoning must include wholesale buying mechanics (MOQ, margin, bulk, resale, reorder cadence).',
      );
    }
    if (productReasoningCount < Math.max(2, Math.ceil(personas.length / 2))) {
      feedback.push(
        'Reasoning is too generic; tie each persona to concrete product/category use cases.',
      );
    }
    if (templatedReasoningCount > Math.floor(personas.length / 2)) {
      feedback.push(
        'Reasoning reads templated. Add specific operational triggers and objections per buyer type.',
      );
    }

    return {
      valid: feedback.length === 0,
      feedback: feedback.slice(0, 8),
    };
  }

  private assessPersonaQueryAlignment(
    rows: Array<BuyerPersona & PersonaQuerySet['queries']>,
    productName: string,
    productCategory: string,
    config: QueryGenerationConfig,
  ): { valid: boolean; feedback: string[] } {
    const feedback: string[] = [];
    const forbiddenTerms = this.forbiddenDriftTerms(
      productName,
      productCategory,
    );

    rows.forEach((row, personaIndex) => {
      if (row.googleSearch.length < config.googleSearchCount) {
        feedback.push(
          `Persona ${personaIndex + 1} is missing googleSearch queries.`,
        );
      }
      if (row.openWeb.length < config.openWebCount) {
        feedback.push(
          `Persona ${personaIndex + 1} is missing openWeb queries.`,
        );
      }
      if (row.directories.length < config.directoriesCount) {
        feedback.push(
          `Persona ${personaIndex + 1} is missing directories queries.`,
        );
      }

      const allQueries = [
        ...row.googleSearch,
        ...row.openWeb,
        ...row.directories,
      ];
      allQueries.forEach((query, queryIndex) => {
        const driftTerm = this.firstForbiddenDriftTerm(query, forbiddenTerms);
        if (driftTerm) {
          feedback.push(
            `Persona ${personaIndex + 1} query ${queryIndex + 1} drifts via "${driftTerm}" and must be replaced.`,
          );
        }
      });
    });

    return {
      valid: feedback.length === 0,
      feedback: feedback.slice(0, 10),
    };
  }

  private buildRetryGuidance(feedback: string[]): string {
    if (!feedback.length) return '';
    return `\n\nPrevious attempt issues to fix:\n- ${feedback.join('\n- ')}\nRegenerate from scratch and correct every issue.`;
  }

  private fallbackBuyerPersonas(
    productName: string,
    productCategory: string,
    supplierCompanyName?: string,
  ): BuyerPersona[] {
    const category = this.inferCategoryContext(productName, productCategory);
    const family = this.detectProductFamily(
      `${productName} ${productCategory}`,
    );
    const supplierHint =
      supplierCompanyName && supplierCompanyName !== 'unknown supplier'
        ? ` for suppliers like ${supplierCompanyName}`
        : '';
    if (family === 'apparel') {
      const workwearProduct = this.isUniformOrWorkwearProduct(
        productName,
        productCategory,
      );
      if (!workwearProduct) {
        return [
          {
            id: 'persona_001',
            name: 'Casual Apparel Distributor',
            businessType: 'casual apparel distributors',
            reasoning: `Distributors buy ${productName} in case-pack volumes for resale to boutiques and online shops${supplierHint}, prioritizing consistent replenishment and margin stability.`,
          },
          {
            id: 'persona_002',
            name: 'Streetwear Retail Buyer',
            businessType: 'streetwear and lifestyle retail buyers',
            reasoning: `Lifestyle retail buyers source ${productName} for rotating seasonal assortments, balancing trend risk, minimum order quantities, and repeat sell-through performance.`,
          },
          {
            id: 'persona_003',
            name: 'Campus Merchandiser',
            businessType: 'college and event merchandise suppliers',
            reasoning: `Campus and event merch suppliers purchase ${productName} in bulk runs around term and event calendars, with objections centered on lead time and decoration-ready quality.`,
          },
          {
            id: 'persona_004',
            name: 'E-commerce Fashion Operator',
            businessType: 'online casualwear brand operators',
            reasoning: `DTC operators buy ${productName} for always-on catalog inventory, focusing on reorder speed, size curve reliability, and landed-unit economics.`,
          },
          {
            id: 'persona_005',
            name: 'Private Label Casual Buyer',
            businessType: 'private label casual apparel buyers',
            reasoning: `Private-label teams source ${productName} as base SKUs for branded resale, prioritizing minimum runs, QC consistency, and margin room after customization.`,
          },
        ];
      }

      return [
        {
          id: 'persona_001',
          name: 'Corporate Uniform Supplier',
          businessType: 'corporate uniform distributors',
          reasoning: `Corporate uniform channels buy ${productName} for recurring staff outfitting programs, where procurement decisions depend on size continuity and repeat-order reliability${supplierHint}.`,
        },
        {
          id: 'persona_002',
          name: 'Hospitality Uniform Outfitter',
          businessType: 'hospitality uniform suppliers',
          reasoning: `Hospitality outfitters source ${productName} for front-of-house dress programs, emphasizing stain resistance, replenishment cadence, and budget-per-staff targets.`,
        },
        {
          id: 'persona_003',
          name: 'Workwear Distributor',
          businessType: 'workwear distributors',
          reasoning: `Workwear distributors purchase ${productName} as part of broader PPE/apparel catalogs, with buying criteria around durability, case-pack economics, and contract pricing.`,
        },
        {
          id: 'persona_004',
          name: 'Value Retail Buyer',
          businessType: 'discount clothing retailers',
          reasoning:
            'Value-focused chains buy reliable basics in large lots for resale at lower price points.',
        },
        {
          id: 'persona_005',
          name: 'Institutional Buyer',
          businessType: 'school and government uniform programs',
          reasoning:
            'Institutions run standardized dress requirements and procure apparel through centralized bulk purchasing.',
        },
        {
          id: 'persona_006',
          name: 'Private Label Buyer',
          businessType: 'private label apparel buyers',
          reasoning:
            'Private-label programs source base garments in quantity and customize them for brand lines.',
        },
      ];
    }

    return [
      {
        id: 'persona_001',
        name: 'Regional Distributor',
        businessType: `${category} distributors`,
        reasoning: `Regional distributors source ${productName} in bulk to serve mixed reseller accounts${supplierHint}, with emphasis on MOQ efficiency and fast restock velocity.`,
      },
      {
        id: 'persona_002',
        name: 'Specialty Wholesaler',
        businessType: `${category} wholesalers`,
        reasoning: `Specialty wholesalers buy ${productName} for downstream dealer/reseller channels, evaluating SKU turn, gross margin, and vendor fill-rate consistency.`,
      },
      {
        id: 'persona_003',
        name: 'Institutional Program Buyer',
        businessType: `${category} institutional procurement`,
        reasoning: `Institutional procurement teams buy ${productName} on contract cycles, with objections centered on compliance specs, bid pricing, and predictable replenishment.`,
      },
      {
        id: 'persona_004',
        name: 'Private Label Program',
        businessType: `${category} private label sourcing`,
        reasoning: `Private-label programs source ${productName} for branded resale assortments, prioritizing customization readiness, lot consistency, and target margin structure.`,
      },
      {
        id: 'persona_005',
        name: 'Import Export Trader',
        businessType: `${category} import export traders`,
        reasoning: `Import/export traders purchase ${productName} in container-scale lots for redistribution, where pricing swings, lead times, and demand seasonality drive purchasing decisions.`,
      },
    ];
  }

  private sanitizeQueryBySource(
    sourceType: QuerySourceType,
    value: string,
    region: string,
    persona: BuyerPersona,
    productName: string,
  ): string {
    const clean = value
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const location =
      region.split(',')[0]?.trim().toLowerCase() || region.trim().toLowerCase();
    const locationWords = location.split(/\s+/).filter(Boolean);
    const regionWords = region
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter(Boolean);
    const productWords = productName
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 2);
    const bannedMaps = new Set([
      'buyer',
      'buyers',
      'wholesale',
      'purchasing',
      'procurement',
      'bulk',
    ]);
    const words = clean.split(/\s+/).filter(Boolean);

    if (sourceType === QuerySourceType.GOOGLE_SEARCH) {
      const kept = words.filter(
        (w) =>
          !bannedMaps.has(w) &&
          !productWords.includes(w) &&
          !locationWords.includes(w),
      );
      const queryWords = this.dedupeWords(kept).slice(
        0,
        Math.max(1, 5 - Math.max(locationWords.length, 1)),
      );
      while (queryWords.length + Math.max(locationWords.length, 1) < 3) {
        queryWords.push('suppliers');
      }
      const finalWords = this.dedupeWords([
        ...queryWords,
        ...(locationWords.length ? locationWords : ['canada']),
      ]).slice(0, 5);
      return finalWords.join(' ');
    }

    if (sourceType === QuerySourceType.OPEN_WEB) {
      const out = this.dedupeWords([...words]);
      const existing = new Set(out);
      for (const rw of regionWords) {
        if (!existing.has(rw)) {
          out.push(rw);
          existing.add(rw);
        }
      }
      while (out.length < 5) {
        out.push('supplier');
      }
      return this.dedupeWords(out).slice(0, 10).join(' ');
    }

    const regionAllWords = region
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter(Boolean);
    const directoryWords = this.dedupeWords(
      words.filter(
        (w) =>
          !regionAllWords.includes(w) &&
          !locationWords.includes(w) &&
          !productWords.includes(w),
      ),
    );
    while (directoryWords.length < 2) {
      directoryWords.push('supplier');
    }
    return this.dedupeWords(directoryWords).slice(0, 4).join(' ');
  }

  private fallbackQueriesForPersona(
    persona: BuyerPersona,
    productName: string,
    region: string,
    config: QueryGenerationConfig,
  ): PersonaQuerySet {
    const categoryPhrase = (persona.businessType || persona.name)
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    const googleSearch = [
      `${categoryPhrase} ${region}`,
      `${categoryPhrase} companies ${region}`,
      `${categoryPhrase} distributors ${region}`,
      `${categoryPhrase} suppliers ${region}`,
      `${categoryPhrase} wholesale ${region}`,
      `${categoryPhrase} vendors ${region}`,
    ];
    const openWeb = [
      `${categoryPhrase} ${productName} ${region}`,
      `${categoryPhrase} supplier ${region}`,
      `${categoryPhrase} bulk supplier ${region}`,
      `${categoryPhrase} distributor network ${region}`,
      `${categoryPhrase} b2b sourcing ${region}`,
    ];
    const directories = [
      `${categoryPhrase}`,
      `${categoryPhrase} suppliers`,
      `${categoryPhrase} distributors`,
      `${categoryPhrase} wholesale`,
    ];

    return {
      id: persona.id,
      queries: {
        googleSearch: this.normalize(
          googleSearch.map((q) =>
            this.sanitizeQueryBySource(
              QuerySourceType.GOOGLE_SEARCH,
              q,
              region,
              persona,
              productName,
            ),
          ),
          config.googleSearchCount,
        ).slice(0, config.googleSearchCount),
        openWeb: this.normalize(
          openWeb.map((q) =>
            this.sanitizeQueryBySource(
              QuerySourceType.OPEN_WEB,
              q,
              region,
              persona,
              productName,
            ),
          ),
          config.openWebCount,
        ).slice(0, config.openWebCount),
        directories: this.normalize(
          directories.map((q) =>
            this.sanitizeQueryBySource(
              QuerySourceType.DIRECTORIES,
              q,
              region,
              persona,
              productName,
            ),
          ),
          config.directoriesCount,
        ).slice(0, config.directoriesCount),
      },
    };
  }

  private resolveQueryGenerationConfig(
    mode: QueryGenerationMode = 'standard',
  ): QueryGenerationConfig {
    if (mode === 'extended') {
      return {
        googleSearchCount: 3,
        openWebCount: 2,
        directoriesCount: 2,
      };
    }

    return {
      googleSearchCount: 2,
      openWebCount: 1,
      directoriesCount: 1,
    };
  }

  async reasonBuyerPersonas(
    productName: string,
    productCategory: string,
    region: string,
    supplierCompanyName?: string,
  ): Promise<BuyerPersona[]> {
    const normalizedProductName = productName.trim();
    const normalizedProductCategory = this.inferCategoryContext(
      normalizedProductName,
      productCategory,
    );
    const normalizedRegion = region.trim();
    const normalizedSupplierCompanyName =
      supplierCompanyName?.trim() || 'unknown supplier';
    const fallbackRefined = () =>
      this.refinePersonas(
        this.fallbackBuyerPersonas(
          normalizedProductName,
          normalizedProductCategory,
          normalizedSupplierCompanyName,
        ),
        normalizedProductName,
        normalizedProductCategory,
      );

    if (!this.client) {
      return fallbackRefined();
    }

    const cacheKey = this.buildPersonaCacheKey(
      normalizedProductName,
      normalizedProductCategory,
      normalizedRegion,
      normalizedSupplierCompanyName,
    );
    const cached = this.getCachedPersonas(cacheKey);
    if (cached) return cached;

    const inFlight = this.inFlightPersonaResults.get(cacheKey);
    if (inFlight) return inFlight;

    if (this.personaRateLimitOpenUntil > Date.now()) {
      const fallback = fallbackRefined();
      this.setCachedPersonas(
        cacheKey,
        fallback,
        Math.min(60_000, this.personaRateLimitCooldownMs),
      );
      this.logger.warn(
        'Persona AI cooldown active after recent rate limit; returning fallback personas.',
      );
      return fallback;
    }

    const targetPersonaCount = 6;

    const systemPrompt = `You are a wholesale market research analyst with deep experience across
product categories including food & beverage, industrial supplies, apparel,
health & beauty, electronics, home goods, and building materials.

Generate distinct buyer personas for wholesale products based on buying
behavior and business logic.

Critical constraints:
- Each persona must represent a different buyer type.
- Include at least one small independent buyer and one larger regional/national buyer.
- Do not assume retail by default; consider distributors, resellers, institutions, and operators where relevant.
- Do not bias toward any single channel unless product constraints clearly require it.
- Avoid demographic stereotypes.
- Anchor all outputs to the exact product name and category.
- Every persona must be a B2B wholesale buyer/account, never end-consumer.
- Reasoning must be specific to operational buying behavior, not generic market claims.
- Include concrete procurement signals (MOQ, reorder cadence, margin expectations, channel motion).
- If product signals casual apparel (hoodie/pullover/streetwear), avoid formal uniform/workwear personas unless explicitly signaled.

Return ONLY valid JSON.`;

    const baseUserPrompt = `Generate ${targetPersonaCount} distinct wholesale buyer personas.

Product: ${normalizedProductName}
Product Category: ${normalizedProductCategory}
Inferred Category Context: ${this.inferCategoryContext(normalizedProductName, normalizedProductCategory)}
Target Region: ${normalizedRegion}
  Supplier Company: ${normalizedSupplierCompanyName}
Price tier: unknown
Minimum order quantity: unknown

For each persona include these fields:
- id
- name
- businessType
- reasoning

Where:
- name is a concise persona label.
- businessType is the buyer type/channel.
- reasoning must summarize:
  1) buyer type and business description,
  2) why they buy (job-to-be-done),
  3) key purchase criteria,
  4) likely objections,
  5) preferred reach channel,
  6) volume range and purchase frequency.

Additional output quality rules:
- Mention the exact product or category context in each reasoning.
- Keep each reasoning specific and non-templated (different operational trigger per persona).
- Prioritize wholesale channels and resale/procurement logic over generic "businesses buy this" phrasing.

Also include "excludedSegmentsNote" describing any intentionally excluded segments and why.

Return JSON exactly:
{
  "personas": [
    {
      "id": "persona_001",
      "name": "...",
      "businessType": "...",
      "reasoning": "..."
    }
  ],
  "excludedSegmentsNote": "..."
}`;

    const pending = (async (): Promise<BuyerPersona[]> => {
      try {
        let retryGuidance = '';

        for (
          let attempt = 1;
          attempt <= this.generationAlignmentMaxAttempts;
          attempt += 1
        ) {
          const text = await this.generateTextWithSystem(
            systemPrompt,
            `${baseUserPrompt}${retryGuidance}`,
            1300,
            this.personaTimeoutMs,
            this.personaRetryMaxAttempts,
          );
          const parsed = this.parseModelJson<{
            personas?: Array<Record<string, unknown>>;
          }>(text);
          const personas = Array.isArray(parsed.personas)
            ? parsed.personas
                .map((item, index) => {
                  const name = String(item.name ?? '').trim();
                  const businessType = String(item.businessType ?? '').trim();
                  const reasoning = String(item.reasoning ?? '').trim();
                  if (!name || !businessType || !reasoning) return null;
                  return {
                    id: this.normalizePersonaId(String(item.id ?? ''), index),
                    name,
                    businessType,
                    reasoning,
                  } satisfies BuyerPersona;
                })
                .filter((item): item is BuyerPersona => !!item)
            : [];

          const refined = this.refinePersonas(
            personas,
            normalizedProductName,
            normalizedProductCategory,
          );
          const capped = refined.slice(0, 12);
          const assessment = this.assessPersonaAlignment(
            capped,
            normalizedProductName,
            normalizedProductCategory,
          );

          if (capped.length >= 2 && assessment.valid) {
            this.setCachedPersonas(cacheKey, capped);
            return capped;
          }

          retryGuidance = this.buildRetryGuidance(assessment.feedback);
          this.logger.warn(
            `Persona alignment failed on attempt ${attempt}/${this.generationAlignmentMaxAttempts}; retrying with corrective guidance.`,
          );
        }

        const fallback = fallbackRefined();
        this.setCachedPersonas(cacheKey, fallback, 30_000);
        return fallback;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const messageLower = message.toLowerCase();
        const status = this.errorStatusCode(err);
        const rateLimited =
          status === 429 ||
          messageLower.includes('rate limit') ||
          messageLower.includes('429');

        if (rateLimited) {
          this.personaRateLimitOpenUntil =
            Date.now() + this.personaRateLimitCooldownMs;
          this.logger.warn(
            `Persona AI rate limited; enabling cooldown for ${this.personaRateLimitCooldownMs}ms.`,
          );
        }

        this.logger.error(`AI persona reasoning failed: ${message}`);
        const fallback = fallbackRefined();
        this.setCachedPersonas(
          cacheKey,
          fallback,
          rateLimited
            ? Math.min(60_000, this.personaRateLimitCooldownMs)
            : 30_000,
        );
        return fallback;
      }
    })();

    this.inFlightPersonaResults.set(cacheKey, pending);
    try {
      return await pending;
    } finally {
      this.inFlightPersonaResults.delete(cacheKey);
    }
  }

  async generateQueriesForPersonas(
    productName: string,
    productCategory: string,
    region: string,
    personas: BuyerPersona[],
    mode: QueryGenerationMode = 'standard',
    supplierCompanyName?: string,
  ): Promise<PersonaQuerySet[]> {
    const config = this.resolveQueryGenerationConfig(mode);
    const normalizedCategory = this.inferCategoryContext(
      productName,
      productCategory,
    );
    const supplierContext = supplierCompanyName?.trim() || 'unknown supplier';
    if (!personas.length) {
      return [];
    }

    if (!this.client) {
      return personas.map((persona) =>
        this.fallbackQueriesForPersona(persona, productName, region, config),
      );
    }

    const systemPrompt = `You are a search query specialist for B2B lead generation scraping.
You generate search queries that find real businesses, not buyer intent phrases.

Query rules by source:
- googleSearch: 3-5 words, "{business category} {location}",
  never include product name or buyer intent words
- openWeb: 5-10 words, category plus product type plus location,
  used as a Google search string
- directories: 2-4 words, industry category only, no location

Query counts:
- googleSearch: ${config.googleSearchCount} queries
- openWeb: ${config.openWebCount} queries
- directories: ${config.directoriesCount} queries

Grounding and drift prevention:
- Use productName and productCategory as hard constraints.
- Keep queries specific to the persona businessType and the target product family.
- Do NOT introduce workwear/uniform/formalwear language unless explicitly present in productName/productCategory.
- For casual clothing items (e.g., hoodies/pullovers), prefer casual apparel, lifestyle retail, merch, and streetwear phrasing.

Return ONLY valid JSON. No preamble, no markdown.`;

    const baseUserPrompt = `Product: ${productName}
Product Category: ${normalizedCategory}
Region: ${region}
  Supplier Company: ${supplierContext}
Personas: ${JSON.stringify(personas)}

Generate search queries for each persona across all three source types.

Return JSON:
{
  "personas": [
    {
      "id": string,
      "queries": {
        "googleSearch": string[],
        "openWeb": string[],
        "directories": string[]
      }
    }
  ]
}`;

    try {
      let retryGuidance = '';

      for (
        let attempt = 1;
        attempt <= this.generationAlignmentMaxAttempts;
        attempt += 1
      ) {
        const text = await this.generateTextWithSystem(
          systemPrompt,
          `${baseUserPrompt}${retryGuidance}`,
          1600,
          this.queryTimeoutMs,
        );
        const parsed = this.parseModelJson<{
          personas?: Array<Record<string, unknown>>;
        }>(text);
        const byId = new Map<string, Record<string, unknown>>();
        for (const row of parsed.personas ?? []) {
          const id = String(row.id ?? '')
            .trim()
            .toLowerCase();
          if (!id) continue;
          byId.set(id, row);
        }

        const candidate = personas.map((persona) => {
          const row = byId.get(persona.id.toLowerCase());
          const rawQueries = (row?.queries ?? {}) as Record<string, unknown>;
          const fallback = this.fallbackQueriesForPersona(
            persona,
            productName,
            region,
            config,
          );

          const rawGoogle = Array.isArray(rawQueries.googleSearch)
            ? rawQueries.googleSearch
            : Array.isArray(rawQueries.googleMaps)
              ? rawQueries.googleMaps
              : [];

          const googleSearch = this.normalize(
            rawGoogle
              .map(String)
              .map((q) =>
                this.sanitizeQueryBySource(
                  QuerySourceType.GOOGLE_SEARCH,
                  q,
                  region,
                  persona,
                  productName,
                ),
              ),
            config.googleSearchCount,
          );

          const openWeb = this.normalize(
            [
              ...(Array.isArray(rawQueries.openWeb)
                ? rawQueries.openWeb
                : []
              ).map(String),
            ].map((q) =>
              this.sanitizeQueryBySource(
                QuerySourceType.OPEN_WEB,
                q,
                region,
                persona,
                productName,
              ),
            ),
            config.openWebCount,
          );

          const directories = this.normalize(
            [
              ...(Array.isArray(rawQueries.directories)
                ? rawQueries.directories
                : []
              ).map(String),
            ].map((q) =>
              this.sanitizeQueryBySource(
                QuerySourceType.DIRECTORIES,
                q,
                region,
                persona,
                productName,
              ),
            ),
            config.directoriesCount,
          );

          return {
            ...persona,
            googleSearch: this.mergeAiWithFallback(
              googleSearch,
              fallback.queries.googleSearch,
              config.googleSearchCount,
            ),
            openWeb: this.mergeAiWithFallback(
              openWeb,
              fallback.queries.openWeb,
              config.openWebCount,
            ),
            directories: this.mergeAiWithFallback(
              directories,
              fallback.queries.directories,
              config.directoriesCount,
            ),
          };
        });

        const assessment = this.assessPersonaQueryAlignment(
          candidate,
          productName,
          normalizedCategory,
          config,
        );
        if (assessment.valid) {
          return candidate.map((row) => ({
            id: row.id,
            queries: {
              googleSearch: row.googleSearch,
              openWeb: row.openWeb,
              directories: row.directories,
            },
          }));
        }

        this.logger.warn(
          `Query generation alignment failed on attempt ${attempt}/${this.generationAlignmentMaxAttempts}; retrying with corrective guidance.`,
        );
        retryGuidance = this.buildRetryGuidance(assessment.feedback);
      }

      throw new Error(
        'Unable to align generated queries with product context after retry loop.',
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`AI query generation failed: ${message}`);
      return personas.map((persona) =>
        this.fallbackQueriesForPersona(persona, productName, region, config),
      );
    }
  }

  async generatePersonaQuerySet(
    productName: string,
    productCategory: string,
    region: string,
    mode: QueryGenerationMode = 'standard',
    supplierCompanyName?: string,
  ): Promise<Array<BuyerPersona & PersonaQuerySet['queries']>> {
    const personas = await this.reasonBuyerPersonas(
      productName,
      productCategory,
      region,
      supplierCompanyName,
    );
    const querySets = await this.generateQueriesForPersonas(
      productName,
      productCategory,
      region,
      personas,
      mode,
      supplierCompanyName,
    );
    const queryById = new Map(
      querySets.map((row) => [row.id, row.queries] as const),
    );

    return personas.map((persona) => {
      const fallback = this.fallbackQueriesForPersona(
        persona,
        productName,
        region,
        this.resolveQueryGenerationConfig(mode),
      );
      const queries = queryById.get(persona.id) ?? fallback.queries;
      return {
        ...persona,
        googleSearch: queries.googleSearch,
        openWeb: queries.openWeb,
        directories: queries.directories,
      };
    });
  }

  private truncateText(
    value: string | null | undefined,
    maxChars: number,
  ): string {
    const normalized = String(value ?? '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!normalized) return '';
    if (normalized.length <= maxChars) return normalized;
    return `${normalized.slice(0, Math.max(1, maxChars - 3)).trim()}...`;
  }

  private normalizeEnrichmentInput(raw: EnrichmentInput): EnrichmentInput {
    const companyName =
      this.truncateText(raw.companyName, 160) || 'Unknown company';
    const descriptionSnippet = this.truncateText(
      raw.descriptionSnippet,
      this.enrichmentBatchConfig.maxContextChars,
    );
    const location = this.truncateText(raw.location, 120);
    const industry = this.truncateText(raw.industry, 120);
    const contactUrl = this.truncateText(raw.contactUrl, 220);
    const employeeCount = Number.isFinite(raw.employeeCount)
      ? Math.max(1, Math.trunc(Number(raw.employeeCount)))
      : undefined;
    const emails = this.normalize(
      (Array.isArray(raw.emails) ? raw.emails : [])
        .map((value) => String(value).trim().toLowerCase())
        .filter((value) => /.+@.+\..+/.test(value)),
      8,
    );

    return {
      companyName,
      descriptionSnippet: descriptionSnippet || undefined,
      location: location || undefined,
      industry: industry || undefined,
      contactUrl: contactUrl || undefined,
      emails,
      employeeCount,
    };
  }

  private enrichmentInputKey(raw: EnrichmentInput): string {
    return [
      raw.companyName.trim().toLowerCase(),
      (raw.location ?? '').trim().toLowerCase(),
      (raw.industry ?? '').trim().toLowerCase(),
      (raw.contactUrl ?? '').trim().toLowerCase(),
      String(raw.employeeCount ?? ''),
      (raw.emails ?? []).join(',').trim().toLowerCase(),
      (raw.descriptionSnippet ?? '').trim().toLowerCase(),
    ].join('||');
  }

  private chunkArray<T>(items: T[], size: number): T[][] {
    const out: T[][] = [];
    for (let i = 0; i < items.length; i += size) {
      out.push(items.slice(i, i + size));
    }
    return out;
  }

  private profileBlockForEnrichment(profile: ProductProfile | null): string {
    if (!profile) {
      return 'No product profile configured; score conservatively.';
    }

    return [
      `Product: ${profile.productName}`,
      `Description: ${profile.description}`,
      `Target industries: ${profile.targetIndustries.join(', ')}`,
      `Target regions: ${profile.targetRegions.join(', ')}`,
      `Company size: ${profile.targetCompanySize ?? 'any'}`,
      `Fit keywords: ${profile.fitKeywords.join(', ')}`,
    ].join('\n');
  }

  private companiesBlockForEnrichment(raws: EnrichmentInput[]): string {
    return raws
      .map((raw, index) => {
        const context =
          this.truncateText(
            raw.descriptionSnippet,
            this.enrichmentBatchConfig.maxContextChars,
          ) || 'none';
        const location = this.truncateText(raw.location, 120) || 'unknown';
        const industry = this.truncateText(raw.industry, 120) || 'unknown';
        const contacts = this.normalize(
          (raw.emails ?? []).map((v) => String(v)),
          6,
        );
        const contactUrl = this.truncateText(raw.contactUrl, 220) || 'none';
        const salesContactSignals = contacts.filter((email) =>
          /^(sales|partnerships?|bizdev|business|bd|wholesale|distribution|procurement|purchasing|orders?|commercial|hello|info)@/i.test(
            email,
          ),
        ).length;
        return `${index + 1}. companyName=${raw.companyName}\n   location=${location}\n   industry=${industry}\n   employeeCount=${raw.employeeCount ?? 'unknown'}\n   contactUrl=${contactUrl}\n   businessEmails=${contacts.join(', ') || 'none'}\n   salesContactSignals=${salesContactSignals}\n   context=${context}`;
      })
      .join('\n');
  }

  private normalizePoorFitSignals(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    return this.normalize(
      value
        .map((item) => String(item).trim().toLowerCase())
        .filter((item) => /^[a-z0-9_\-\s]{2,80}$/i.test(item)),
      12,
    );
  }

  private fallbackEnrichmentSummary(
    raw: EnrichmentInput,
    reason: string,
  ): string {
    const context = this.truncateText(raw.descriptionSnippet, 220);
    if (!context) {
      return `${reason} ${raw.companyName} requires manual review.`;
    }
    return `${reason} ${raw.companyName} appears relevant to: ${context}`;
  }

  private fallbackEnrichmentResult(
    raw: EnrichmentInput,
    profile: ProductProfile | null,
    reason: string,
    signal: string,
  ): EnrichmentResult {
    const heuristicScore = profile ? this.scoreFit(raw, profile) : 0;
    const poorFitSignals = [signal];
    if (heuristicScore < 40) {
      poorFitSignals.push('low_fit_score');
    }

    return {
      industry: 'unknown',
      summary: this.fallbackEnrichmentSummary(raw, reason),
      score: heuristicScore,
      poorFitSignals,
    };
  }

  private normalizeEnrichmentResult(
    raw: EnrichmentInput,
    row: Record<string, unknown>,
    profile: ProductProfile | null,
  ): EnrichmentResult {
    const modelScoreRaw = Number(row.score);
    const hasModelScore = Number.isFinite(modelScoreRaw);
    const modelScore = Math.min(
      100,
      Math.max(0, hasModelScore ? modelScoreRaw : 0),
    );
    const heuristicScore = profile ? this.scoreFit(raw, profile) : 0;
    const score = hasModelScore
      ? Math.round(modelScore * 0.8 + heuristicScore * 0.2)
      : heuristicScore;

    const industryRaw = String(row.industry ?? '').trim();
    const summaryRaw = String(row.summary ?? '').trim();
    const poorFitSignals = this.normalizePoorFitSignals(row.poorFitSignals);

    if (score < 40 && !poorFitSignals.includes('low_fit_score')) {
      poorFitSignals.push('low_fit_score');
    }
    if (
      hasModelScore &&
      heuristicScore >= modelScore + 20 &&
      !poorFitSignals.includes('score_adjusted_by_heuristic')
    ) {
      poorFitSignals.push('score_adjusted_by_heuristic');
    }

    return {
      industry: industryRaw || 'unknown',
      summary:
        summaryRaw ||
        this.fallbackEnrichmentSummary(raw, 'Model returned limited detail.'),
      score,
      poorFitSignals,
    };
  }

  private async enrichChunk(
    raws: EnrichmentInput[],
    profile: ProductProfile | null,
    chunkIndex: number,
    totalChunks: number,
  ): Promise<EnrichmentResult[]> {
    const profileBlock = this.profileBlockForEnrichment(profile);
    const companiesBlock = this.companiesBlockForEnrichment(raws);

    const prompt = `You are a wholesale sales analyst evaluating whether a prospect account is a good fit to carry or distribute a product.

  Your job: give a clear, evidence-based verdict from provided facts. Do not invent facts.

  Return ONLY valid JSON (no markdown) in this shape:
  {"items":[{"index":1,"industry":"short category label","summary":"2-4 sentences","score":0-100,"poorFitSignals":["..."]}]}

  Per company, evaluate these five dimensions (1-5), each with one-sentence rationale:
  1) Channel fit
  2) Category alignment
  3) Volume potential
  4) Operational fit
  5) Strategic value

  Evidence you must explicitly use when present:
  - Company size evidence (employeeCount and size cues in context)
  - Pricing alignment (premium/value/enterprise cues vs product positioning)
  - Industry + keyword overlap with product profile
  - What the company is known for / appears to sell
  - Contactability signals (contact page, sales or business emails)

  Then derive:
  - overall fit tier: Strong / Moderate / Weak / Disqualify
  - top 2 reasons to pursue
  - top 2 risks/caution flags
  - one specific next action
  - unknown fields that most change assessment

  Output mapping rules:
  - score: integer 0-100, mapped from your five-dimension assessment and overall fit tier.
  - summary: concise paragraph that includes fit tier, dimension highlights, pursue/risk points, and next action.
  - poorFitSignals: concise machine-friendly flags (e.g., "channel_mismatch", "category_unknown", "volume_low", "operational_gap", "strategic_limited", "insufficient_data").

  Scoring discipline:
  - Return exactly ${raws.length} items.
  - index is 1-based and maps to input order.
  - Do not assign identical scores unless evidence is genuinely identical.
  - If data is too thin for a dimension, mark it as insufficient data in reasoning and include "insufficient_data" in poorFitSignals.
  - Do not default to Moderate as a hedge.
  - Penalize product-family mismatch (e.g., formal/workwear-oriented account for a casual hoodie profile).
  - Penalize weak contactability (no contact page and no business/sales emails) as an execution risk.
  - Disqualify seller-only storefronts (shop-now/cart/consumer D2C patterns) unless there is explicit buyer-side channel evidence (dealer, distributor, reseller, procurement, private-label, wholesale account).

  Product profile:
  ${profileBlock}

  Prospect accounts:
  ${companiesBlock}`;

    try {
      const maxTokens = Math.min(
        this.enrichmentBatchConfig.maxTokens,
        Math.max(300, raws.length * 120),
      );
      const text = await this.generateTextWithSystem(
        'You are a strict JSON API. Output JSON only and do not omit rows.',
        prompt,
        maxTokens,
        this.enrichmentBatchConfig.timeoutMs,
      );

      const parsed = this.parseModelJson<{
        items?: Array<Record<string, unknown>>;
      }>(text);
      const indexed = new Map<number, Record<string, unknown>>();
      for (const row of parsed.items ?? []) {
        const index = Number(row.index);
        if (!Number.isFinite(index)) continue;
        indexed.set(Math.trunc(index), row);
      }

      return raws.map((raw, idx) => {
        const row = indexed.get(idx + 1);
        if (!row) {
          this.stats.enrichmentRowsFallback += 1;
          return this.fallbackEnrichmentResult(
            raw,
            profile,
            'Enrichment row missing.',
            'enrichment_row_missing',
          );
        }

        this.stats.enrichmentRowsModelAssisted += 1;
        return this.normalizeEnrichmentResult(raw, row, profile);
      });
    } catch (err) {
      this.stats.enrichmentBatchesFailed += 1;
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(
        `AI enrichment chunk ${chunkIndex}/${totalChunks} failed for ${raws.length} leads: ${message}`,
      );

      return raws.map((raw) => {
        this.stats.enrichmentRowsFallback += 1;
        return this.fallbackEnrichmentResult(
          raw,
          profile,
          'Enrichment failed: model error.',
          'enrichment_error',
        );
      });
    }
  }

  async enrichLeadsBatch(
    raws: EnrichmentInput[],
    profile: ProductProfile | null,
  ): Promise<EnrichmentResult[]> {
    if (!raws.length) return [];

    const normalized = raws.map((raw) => this.normalizeEnrichmentInput(raw));

    if (!this.client) {
      return normalized.map((raw) => {
        this.stats.enrichmentRowsFallback += 1;
        return this.fallbackEnrichmentResult(
          raw,
          profile,
          'Enrichment skipped: configure AI provider.',
          'ai_not_configured',
        );
      });
    }

    const unique: EnrichmentInput[] = [];
    const indexByKey = new Map<string, number>();
    const indexMap: number[] = [];
    for (const raw of normalized) {
      const key = this.enrichmentInputKey(raw);
      const existing = indexByKey.get(key);
      if (existing != null) {
        indexMap.push(existing);
        continue;
      }
      const next = unique.length;
      unique.push(raw);
      indexByKey.set(key, next);
      indexMap.push(next);
    }

    if (unique.length < normalized.length) {
      this.stats.enrichmentRowsDeduplicated +=
        normalized.length - unique.length;
    }

    const chunks = this.chunkArray(
      unique,
      this.enrichmentBatchConfig.batchSize,
    );
    this.stats.enrichmentBatchesRequested += chunks.length;

    const uniqueResults: EnrichmentResult[] = [];
    for (const [i, chunk] of chunks.entries()) {
      const chunkResults = await this.enrichChunk(
        chunk,
        profile,
        i + 1,
        chunks.length,
      );
      uniqueResults.push(...chunkResults);
    }

    return indexMap.map((idx) => {
      const row = uniqueResults[idx];
      return (
        row ??
        this.fallbackEnrichmentResult(
          normalized[idx],
          profile,
          'Enrichment failed: no result.',
          'enrichment_error',
        )
      );
    });
  }

  async enrichLead(
    raw: EnrichmentInput,
    profile: ProductProfile | null,
  ): Promise<EnrichmentResult> {
    const [result] = await this.enrichLeadsBatch([raw], profile);
    return (
      result ??
      this.fallbackEnrichmentResult(
        this.normalizeEnrichmentInput(raw),
        profile,
        'Enrichment failed: no result.',
        'enrichment_error',
      )
    );
  }

  private deriveTemplateFields(lead: EmailDraftInput): {
    specificCategory: string;
    supplierName: string;
    reasons: [string, string, string];
  } {
    const specificCategory =
      lead.industry?.trim() ||
      lead.summary?.trim().split(/[.\n]/, 1)[0]?.trim() ||
      'your market segment';

    const productName = lead.productName?.trim() || 'this product line';
    const reason1 = `You already operate in ${specificCategory}, and ${productName} aligns with your current buying profile.`;
    const reason2 = lead.location?.trim()
      ? `Strong buyer interest has been observed in ${lead.location.trim()} for this category.`
      : `The category has consistent wholesale demand with repeat order potential.`;
    const reason3 = `Flexible MOQs with reliable lead times from our supplier network support easier planning.`;

    return {
      specificCategory,
      supplierName: 'our supplier network',
      reasons: [reason1, reason2, reason3],
    };
  }

  private renderTemplateDraft(
    lead: EmailDraftInput,
    compliance: EmailComplianceProfile,
    fields: {
      specificCategory: string;
      supplierName: string;
      reasons: [string, string, string];
    },
  ): EmailDraftOutput {
    const targetCompany = lead.companyName.trim();
    const productName = lead.productName?.trim() || 'this line';
    const subject = `Sourced This for ${targetCompany} Specifically`;
    const unsubscribeInstruction =
      compliance.unsubscribeText?.trim() ||
      `To unsubscribe from future emails, click here: ${compliance.unsubscribeUrl || compliance.website}.`;

    const body = [
      `Hi Team at ${targetCompany},`,
      '',
      `I'll keep this brief -- I noticed ${targetCompany} specializes in ${fields.specificCategory}, and I sourced something I think is worth 60 seconds of your time.`,
      '',
      `${productName} from ${fields.supplierName} is currently available through ${compliance.companyName}, and it fits your profile for a few reasons:`,
      '',
      `-> ${fields.reasons[0]}`,
      `-> ${fields.reasons[1]}`,
      `-> ${fields.reasons[2]}`,
      '',
      'We operate as a one-stop wholesale marketplace -- think Amazon, but built for B2B buyers. Hundreds of suppliers, one account, one relationship.',
      '',
      "Take a look at our full catalogue when you have a moment -- there's a good chance more than one line will be relevant to your buying cycle.",
      '',
      `[View Full Catalogue -> ${compliance.catalogueUrl}]`,
      '',
      "Pricing details are available on request -- just book a quick 15-minute call and I'll walk you through everything, including any current deals on this line.",
      '',
      `[Book a Call -> ${compliance.bookCallUrl}]`,
      '',
      'Looking forward to connecting.',
      '',
      `${compliance.senderName}`,
      `${compliance.senderTitle}`,
      `${compliance.companyName}`,
      `${compliance.postalAddress}`,
      `${compliance.phone} | ${compliance.senderEmail}`,
      `${compliance.website}`,
      '',
      '---',
      '',
      `This commercial electronic message was sent in accordance with Canada's Anti-Spam Legislation (CASL). It was directed to ${targetCompany} based on your publicly available business information and the relevance of our products to your industry.`,
      '',
      unsubscribeInstruction,
    ].join('\n');

    return {
      leadId: lead.leadId,
      subject,
      body,
      recipients: lead.emails,
    };
  }

  async generateEmailDraftsBatch(
    inputs: EmailDraftInput[],
    compliance: EmailComplianceProfile,
  ): Promise<EmailDraftOutput[]> {
    if (!inputs.length) return [];

    const fallback = inputs.map((lead) =>
      this.renderTemplateDraft(
        lead,
        compliance,
        this.deriveTemplateFields(lead),
      ),
    );

    if (!this.client) {
      return fallback;
    }

    const leadBlock = inputs
      .map((lead, i) => {
        const context =
          [lead.summary, lead.industry, lead.location]
            .filter(Boolean)
            .join(' | ') || 'none';
        return `${i + 1}. leadId=${lead.leadId}\n   companyName=${lead.companyName}\n   productName=${lead.productName ?? 'unknown'}\n   recipients=${lead.emails.join(', ') || 'none'}\n   context=${context}`;
      })
      .join('\n');

    const userPrompt = `You are preparing fields to fill a fixed outbound email template.
Return ONLY valid JSON in this exact shape:
{"items":[{"leadId":"...","specificCategory":"...","supplierName":"...","reason1":"...","reason2":"...","reason3":"..."}]}

Rules:
- Return exactly ${inputs.length} items, one per leadId in the same order.
- Keep every reason factual and grounded in provided lead context.
- Do not invent numbers, guarantees, certifications, or named customers.
- If context is sparse, keep statements generic but relevant to wholesale buying.
- specificCategory should be a concise category/market phrase.
- supplierName should be concise and professional.
- reason1/2/3 each one sentence.
- Output JSON only with no markdown.

Leads:
${leadBlock}`;

    try {
      const text = await this.generateTextWithSystem(
        'You are a strict JSON API. Output JSON only.',
        userPrompt,
        Math.min(this.systemMaxTokens, Math.max(700, inputs.length * 260)),
        this.queryTimeoutMs,
      );
      const parsed = this.parseModelJson<{
        items?: Array<Record<string, unknown>>;
      }>(text);
      const byId = new Map<string, Record<string, unknown>>();
      for (const row of parsed.items ?? []) {
        const leadId = String(row.leadId ?? '').trim();
        if (!leadId) continue;
        byId.set(leadId, row);
      }

      return inputs.map((lead) => {
        const row = byId.get(lead.leadId) ?? {};
        const fallbackFields = this.deriveTemplateFields(lead);
        const specificCategory =
          String(
            row.specificCategory ?? fallbackFields.specificCategory,
          ).trim() || fallbackFields.specificCategory;
        const supplierName =
          String(row.supplierName ?? fallbackFields.supplierName).trim() ||
          fallbackFields.supplierName;
        const reason1 =
          String(row.reason1 ?? fallbackFields.reasons[0]).trim() ||
          fallbackFields.reasons[0];
        const reason2 =
          String(row.reason2 ?? fallbackFields.reasons[1]).trim() ||
          fallbackFields.reasons[1];
        const reason3 =
          String(row.reason3 ?? fallbackFields.reasons[2]).trim() ||
          fallbackFields.reasons[2];

        return this.renderTemplateDraft(lead, compliance, {
          specificCategory,
          supplierName,
          reasons: [reason1, reason2, reason3],
        });
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`AI email draft generation failed: ${message}`);
      return fallback;
    }
  }

  async suggestTargeting(
    productName: string,
    maxQueries = 4,
    preferredRegion?: string,
  ): Promise<TargetingSuggestion> {
    const familyOverride = this.familyTargeting(productName);
    if (familyOverride) {
      return {
        ...familyOverride,
        queries: this.ensureQueryCount(
          familyOverride.queries,
          productName.trim(),
          familyOverride.categories,
          familyOverride.industries,
          maxQueries,
          preferredRegion,
        ),
      };
    }

    if (!this.client) {
      return this.keywordFallback(productName, maxQueries, preferredRegion);
    }

    const regionLine = preferredRegion?.trim()
      ? `Preferred region: ${preferredRegion.trim()}`
      : 'Preferred region: none';

    const prompt = `You are helping generate lead-search parameters for a B2B sales tool.
Product name: ${productName}
${regionLine}

Return ONLY valid JSON with this shape:
{"description":"short product description for profile","categories":["..."],"industries":["..."],"keywords":["..."],"queries":["..."]}

Rules:
- categories: 2-6 accurate product categories (example: HR Tech, Fintech, Supply Chain Software). Prefer buyer-side categories when possible.
- industries: 3-6 buyer industries or company types that would actually purchase or resell this product. Do not return consumer retail niches unless the product is clearly consumer-only.
- keywords: 4-8 short keyword phrases that signal B2B demand, supplier channels, or procurement intent.
- queries: 3-8 search queries suitable for Google Maps or business directories.
- queries must mention either a category or buyer industry so targeting is specific.
  - prioritize narrow, high-intent buyer discovery over generic search terms.
  - prefer buyer-side terms such as wholesale, distributor, supplier, reseller, procurement, purchasing, contractor, private label, mass market, discount, or big box buyers.
- If the product is apparel or clothing, treat it as generic mass-market clothing unless the product name clearly signals premium fashion. Favor queries for basic clothing buyers, value apparel distributors, private label apparel buyers, discount clothing retailers, general merchandise apparel suppliers, and big box retail buyers.
- If preferred region is provided, all queries must explicitly include that region.
- Keep output practical and concise.`;

    try {
      const text = await this.generateText(prompt);
      const parsed = this.parseModelJson<Partial<TargetingSuggestion>>(text);
      const categories = Array.isArray(parsed.categories)
        ? parsed.categories.map(String)
        : [];
      const industries = Array.isArray(parsed.industries)
        ? parsed.industries.map(String)
        : [];
      const keywords = Array.isArray(parsed.keywords)
        ? parsed.keywords.map(String)
        : [];
      const queries = Array.isArray(parsed.queries)
        ? parsed.queries.map(String)
        : [];
      const description = String(parsed.description ?? '').trim();

      const normalized = {
        description:
          description ||
          `${productName.trim()} for business teams looking to improve outcomes.`,
        categories: this.normalize(categories, 6),
        industries: this.normalize(industries, 6),
        keywords: this.normalize(keywords, 8),
        queries: this.normalize(queries, Math.max(1, maxQueries)),
      };

      if (
        this.detectProductFamily(productName) === 'apparel' &&
        !this.hasApparelSignal([
          description,
          ...normalized.categories,
          ...normalized.industries,
          ...normalized.keywords,
          ...normalized.queries,
        ])
      ) {
        return this.keywordFallback(productName, maxQueries, preferredRegion);
      }

      if (
        this.detectProductFamily(productName) === 'apparel' &&
        this.hasSoftwareFinanceSignal([
          ...normalized.categories,
          ...normalized.industries,
          ...normalized.keywords,
        ])
      ) {
        return this.keywordFallback(productName, maxQueries, preferredRegion);
      }

      if (
        normalized.industries.length === 0 ||
        normalized.queries.length === 0
      ) {
        return this.keywordFallback(productName, maxQueries, preferredRegion);
      }

      return {
        description: normalized.description,
        categories: normalized.categories,
        industries: normalized.industries,
        keywords: normalized.keywords,
        queries: this.ensureQueryCount(
          normalized.queries,
          productName.trim(),
          normalized.categories,
          normalized.industries,
          maxQueries,
          preferredRegion,
        ),
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`AI targeting generation failed: ${message}`);
      return this.keywordFallback(productName, maxQueries, preferredRegion);
    }
  }

  async suggestProspectDomains(
    query: string,
    maxDomains = 6,
  ): Promise<string[]> {
    const embedded = (
      query.match(/\b[a-z0-9-]+\.(?:com|io|ai|co|net|org|ca)\b/gi) ?? []
    ).map(String);

    if (!this.client) {
      return Array.from(new Set(embedded)).slice(0, maxDomains);
    }

    const prompt = `Given this B2B prospecting query, return ONLY valid JSON in the shape {"domains":["example.com"]}.

Query: ${query}

Rules:
- Return 0 to ${Math.max(1, maxDomains)} likely company or organization domains relevant to the query.
- Do NOT include search engines, software review sites, social networks, forums, encyclopedias, or app marketplaces.
- Prefer domains likely to have direct company/contact pages.
- Use bare domains only (no protocol, no path).`;

    try {
      const text = await this.generateText(prompt);
      const parsed = this.parseModelJson<DomainSuggestion>(text);
      const normalized = this.normalize(
        Array.isArray(parsed.domains)
          ? parsed.domains.map((d) => String(d).toLowerCase())
          : [],
        maxDomains,
      ).filter((d) => /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(d));

      const out = Array.from(new Set([...embedded, ...normalized])).slice(
        0,
        maxDomains,
      );
      return out;
    } catch {
      return Array.from(new Set(embedded)).slice(0, maxDomains);
    }
  }
}
