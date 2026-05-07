import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Queue } from 'bullmq';
import { LessThanOrEqual, Repository } from 'typeorm';
import { EmailMessageRecord } from '../entities/email-message-record.entity';
import { CompanyFitRecord } from '../entities/company-fit-record.entity';
import { CompanyFitRunLog } from '../entities/company-fit-run-log.entity';
import { IcpConfig } from '../entities/icp-config.entity';
import { QuerySet } from '../entities/query-set.entity';
import { ScrapeJob } from '../entities/scrape-job.entity';
import { computeCompanyFit } from './company-fit.scoring';
import {
  companyFitJobId,
  CompanyFitQueuePayload,
  QUEUE_COMPANY_FIT,
} from './company-fit.queue';
import {
  CollectorResult,
  IcpConfigShape,
  TriggerMode,
} from './company-fit.types';
import {
  canonicalRootDomain,
  confidenceRound,
  extractDomainFromEmail,
  hashKey,
  isDisposableDomain,
  isFreemailDomain,
} from './company-fit.util';
import { CompanyFitQueryDto } from './dto/company-fit-query.dto';
import { TriggerBatchDto } from './dto/trigger-batch.dto';
import { TriggerOnDemandDto } from './dto/trigger-on-demand.dto';
import { TriggerScheduledDto } from './dto/trigger-scheduled.dto';
import { TriggerRealTimeDto } from './dto/trigger-real-time.dto';
import { UpsertIcpConfigDto } from './dto/upsert-icp-config.dto';
import { EmailContentCollector } from './collectors/email-content.collector';
import { EmailMetadataCollector } from './collectors/email-metadata.collector';
import { LinkIntelCollector } from './collectors/link-intel.collector';
import {
  CollectorContext,
  SignalCollector,
} from './collectors/signal-collector.interface';

type ProviderCircuit = {
  events: Array<{ ts: number; ok: boolean }>;
  openUntil: number;
};

@Injectable()
export class CompanyFitService implements OnModuleInit {
  private readonly logger = new Logger(CompanyFitService.name);
  private readonly providerCircuit = new Map<string, ProviderCircuit>();

  constructor(
    @InjectRepository(CompanyFitRecord)
    private readonly records: Repository<CompanyFitRecord>,
    @InjectRepository(CompanyFitRunLog)
    private readonly runLogs: Repository<CompanyFitRunLog>,
    @InjectRepository(IcpConfig)
    private readonly icpConfigs: Repository<IcpConfig>,
    @InjectRepository(EmailMessageRecord)
    private readonly emailRecords: Repository<EmailMessageRecord>,
    @InjectRepository(QuerySet)
    private readonly querySets: Repository<QuerySet>,
    @InjectRepository(ScrapeJob)
    private readonly scrapeJobs: Repository<ScrapeJob>,
    @InjectQueue(QUEUE_COMPANY_FIT)
    private readonly queue: Queue<CompanyFitQueuePayload>,
    private readonly config: ConfigService,
    private readonly emailMetadataCollector: EmailMetadataCollector,
    private readonly emailContentCollector: EmailContentCollector,
    private readonly linkIntelCollector: LinkIntelCollector,
  ) {}

  async onModuleInit(): Promise<void> {
    const count = await this.icpConfigs.count();
    if (count > 0) return;

    const defaults = this.icpConfigs.create({
      version: '1.0.0',
      productName: 'B2B SaaS Product',
      targetCategories: ['e-commerce', 'logistics', 'D2C brand'],
      useCaseKeywords: ['inventory management', 'order fulfillment'],
      targetVerticals: ['retail', 'manufacturing', 'wholesale distribution'],
      headcountMin: 11,
      headcountMax: 1000,
      headcountIdealMin: 51,
      headcountIdealMax: 200,
      competitorTools: [],
      compatibleTools: [],
      wholesaleIndicators: [
        'agency',
        'reseller',
        'systems integrator',
        'MSP',
        'white-label',
      ],
      excludedDomains: [],
      weights: {
        product_alignment: 0.35,
        size: 0.25,
        vertical: 0.25,
        wholesale_posture: 0.15,
      },
      isActive: true,
    });

    await this.icpConfigs.save(defaults);
  }

  async listRecords(query: CompanyFitQueryDto): Promise<CompanyFitRecord[]> {
    const limit = query.limit ?? 100;
    const where = query.fitBand ? { fitBand: query.fitBand } : {};
    return this.records.find({
      where,
      take: limit,
      order: { fitScore: 'DESC', enrichedAt: 'DESC' },
    });
  }

  async getRecordByDomain(domain: string): Promise<CompanyFitRecord> {
    const canonical = canonicalRootDomain(domain);
    const row = await this.records.findOne({ where: { domain: canonical } });
    if (!row) {
      throw new NotFoundException(
        `No fit record found for domain: ${canonical}`,
      );
    }
    return row;
  }

  async getActiveIcp(): Promise<IcpConfig> {
    const active = await this.icpConfigs.findOne({
      where: { isActive: true },
      order: { updatedAt: 'DESC' },
    });
    if (active) return active;

    const fallback = await this.icpConfigs.findOne({
      order: { updatedAt: 'DESC' },
    });
    if (!fallback) {
      throw new NotFoundException('No ICP config found');
    }
    return fallback;
  }

  async listIcpConfigs(): Promise<IcpConfig[]> {
    return this.icpConfigs.find({ order: { createdAt: 'DESC' } });
  }

  async upsertIcpConfig(dto: UpsertIcpConfigDto): Promise<IcpConfig> {
    this.validateIcpWeights(dto.weights);
    this.validateIcpBands(dto);

    await this.icpConfigs.update({ isActive: true }, { isActive: false });

    const existing = await this.icpConfigs.findOne({
      where: { version: dto.version },
    });
    const row = existing ?? this.icpConfigs.create();
    row.version = dto.version;
    row.productName = dto.product_name.trim();
    row.targetCategories = this.normalizeTextList(dto.target_categories);
    row.useCaseKeywords = this.normalizeTextList(dto.use_case_keywords);
    row.targetVerticals = this.normalizeTextList(dto.target_verticals);
    row.headcountMin = Math.trunc(dto.headcount_min);
    row.headcountMax = Math.trunc(dto.headcount_max);
    row.headcountIdealMin = Math.trunc(dto.headcount_ideal_min);
    row.headcountIdealMax = Math.trunc(dto.headcount_ideal_max);
    row.competitorTools = this.normalizeTextList(dto.competitor_tools);
    row.compatibleTools = this.normalizeTextList(dto.compatible_tools);
    row.wholesaleIndicators = this.normalizeTextList(dto.wholesale_indicators);
    row.excludedDomains = this.normalizeDomainList(dto.excluded_domains ?? []);
    row.weights = {
      product_alignment: dto.weights.product_alignment,
      size: dto.weights.size,
      vertical: dto.weights.vertical,
      wholesale_posture: dto.weights.wholesale_posture,
    };
    row.isActive = true;

    const saved = await this.icpConfigs.save(row);

    await this.queue.add(
      'company-fit',
      { mode: 'icp_rescore', icpVersion: saved.version },
      { jobId: companyFitJobId('icp_rescore', saved.version) },
    );

    return saved;
  }

  async enqueueOnDemand(
    dto: TriggerOnDemandDto,
  ): Promise<{ queued: boolean; jobId: string }> {
    if (!dto.domain && !dto.contactId) {
      throw new BadRequestException('Either domain or contactId is required');
    }

    const key = dto.domain ? canonicalRootDomain(dto.domain) : dto.contactId!;
    const job = await this.queue.add(
      'company-fit',
      {
        mode: 'on_demand',
        domain: dto.domain,
        contactId: dto.contactId,
        force: dto.force ?? false,
      },
      { jobId: companyFitJobId('on_demand', hashKey(`${key}:${Date.now()}`)) },
    );

    return { queued: true, jobId: String(job.id) };
  }

  async enqueueRealTime(
    dto: TriggerRealTimeDto,
  ): Promise<{ queued: boolean; jobId: string }> {
    const key =
      dto.recordId ??
      `${dto.sender?.address ?? 'unknown'}:${dto.timestamp_received}`;
    const job = await this.queue.add(
      'company-fit',
      {
        mode: 'real_time',
        recordId: dto.recordId,
        senderAddress: dto.sender?.address,
        senderCanonicalId: dto.sender?.canonical_id,
        timestampReceived: dto.timestamp_received,
      },
      { jobId: companyFitJobId('real_time', hashKey(key)) },
    );

    return { queued: true, jobId: String(job.id) };
  }

  async enqueueBatch(
    dto: TriggerBatchDto,
  ): Promise<{ queued: number; jobId: string }> {
    const explicitDomains = Array.from(
      new Set((dto.domains ?? []).map((domain) => canonicalRootDomain(domain))),
    );
    const domains = explicitDomains.length
      ? explicitDomains
      : await this.discoverDomainsFromContacts(1000);
    const key = dto.scrapeJobId ?? hashKey(domains.slice().sort().join(','));

    const job = await this.queue.add(
      'company-fit',
      {
        mode: 'batch',
        domains,
        scrapeJobId: dto.scrapeJobId,
        force: dto.force ?? false,
      },
      { jobId: companyFitJobId('batch', hashKey(`${key}:${Date.now()}`)) },
    );

    return { queued: domains.length, jobId: String(job.id) };
  }

  async enqueueScheduled(
    dto: TriggerScheduledDto,
  ): Promise<{ queued: boolean; jobId: string }> {
    const staleDays = dto.staleDays ?? 30;
    const limit = dto.limit ?? 500;
    const job = await this.queue.add(
      'company-fit',
      { mode: 'scheduled', staleDays, limit },
      {
        jobId: companyFitJobId(
          'scheduled',
          hashKey(`${staleDays}-${limit}:${Date.now()}`),
        ),
      },
    );

    return { queued: true, jobId: String(job.id) };
  }

  async processQueuePayload(payload: CompanyFitQueuePayload): Promise<void> {
    switch (payload.mode) {
      case 'real_time':
        await this.runRealTime(payload);
        return;
      case 'on_demand':
        await this.runOnDemand(payload);
        return;
      case 'batch':
        await this.runBatch(payload);
        return;
      case 'scheduled':
        await this.runScheduled(payload);
        return;
      case 'icp_rescore':
        await this.runIcpRescore(payload.icpVersion);
        return;
      default:
        return;
    }
  }

  private async runRealTime(
    payload: Extract<CompanyFitQueuePayload, { mode: 'real_time' }>,
  ): Promise<void> {
    if (payload.recordId) {
      const record = await this.emailRecords.findOne({
        where: { id: payload.recordId },
      });
      if (!record || record.isAutomated) return;
      const senderAddress = this.senderAddress(record.sender);
      if (!senderAddress) return;
      const domain = extractDomainFromEmail(senderAddress);
      if (!domain) return;
      await this.enrichDomain(domain, 'real_time', {
        force: payload.force ?? false,
      });
      return;
    }

    if (!payload.senderAddress) return;
    const domain = extractDomainFromEmail(payload.senderAddress);
    if (!domain) return;
    await this.enrichDomain(domain, 'real_time', {
      force: payload.force ?? false,
    });
  }

  private async runOnDemand(
    payload: Extract<CompanyFitQueuePayload, { mode: 'on_demand' }>,
  ): Promise<void> {
    if (payload.domain) {
      await this.enrichDomain(payload.domain, 'on_demand', {
        force: payload.force ?? false,
      });
      return;
    }

    if (!payload.contactId) {
      throw new BadRequestException('on_demand requires domain or contactId');
    }

    const record = await this.emailRecords.findOne({
      where: { id: payload.contactId },
    });
    if (!record) {
      throw new NotFoundException(
        `Contact record not found: ${payload.contactId}`,
      );
    }

    const senderAddress = this.senderAddress(record.sender);
    if (!senderAddress) {
      throw new BadRequestException(
        `Contact ${payload.contactId} does not have sender.address`,
      );
    }

    const domain = extractDomainFromEmail(senderAddress);
    if (!domain) {
      throw new BadRequestException(
        `Unable to extract domain from sender: ${senderAddress}`,
      );
    }

    await this.enrichDomain(domain, 'on_demand', {
      force: payload.force ?? false,
    });
  }

  private async runBatch(
    payload: Extract<CompanyFitQueuePayload, { mode: 'batch' }>,
  ): Promise<void> {
    const domains = payload.domains?.length
      ? payload.domains
      : await this.discoverDomainsFromContacts(2000);
    for (const domain of domains) {
      await this.enrichDomain(domain, 'batch', {
        force: payload.force ?? false,
        scrapeJobId: payload.scrapeJobId,
      });
    }
  }

  private async runScheduled(
    payload: Extract<CompanyFitQueuePayload, { mode: 'scheduled' }>,
  ): Promise<void> {
    const staleDays = payload.staleDays ?? 30;
    const limit = payload.limit ?? 500;
    const staleThreshold = new Date(
      Date.now() - staleDays * 24 * 60 * 60 * 1000,
    );

    const stale = await this.records.find({
      where: {
        enrichedAt: LessThanOrEqual(staleThreshold),
      },
      take: limit,
      order: { enrichedAt: 'ASC' },
    });

    const staleDomains = stale.map((row) => row.domain);
    const fallbackDomains = staleDomains.length
      ? staleDomains
      : await this.discoverDomainsFromContacts(limit);

    for (const domain of fallbackDomains) {
      await this.enrichDomain(domain, 'scheduled', { force: true });
    }
  }

  private async runIcpRescore(icpVersion: string): Promise<void> {
    const domains = await this.records.find({
      select: { domain: true },
      order: { updatedAt: 'DESC' },
      take: 100000,
    });
    const unique = Array.from(
      new Set(domains.map((row) => row.domain).filter(Boolean)),
    );
    for (const domain of unique) {
      await this.enrichDomain(domain, 'icp_rescore', {
        force: true,
        overrideIcpVersion: icpVersion,
      });
    }
  }

  private async enrichDomain(
    domainInput: string,
    triggerMode: TriggerMode,
    options: {
      force: boolean;
      overrideIcpVersion?: string;
      scrapeJobId?: string;
    },
  ): Promise<void> {
    const now = new Date();
    const domain = canonicalRootDomain(domainInput);

    if (!domain) return;

    const activeIcp = await this.resolveIcp(options.overrideIcpVersion);
    const icp = this.toIcpShape(activeIcp);
    const productRubric = await this.resolveProductRubric(options.scrapeJobId);

    const skipReason = this.skipReason(domain, icp.excluded_domains);
    if (skipReason) {
      await this.logRun({
        domain,
        triggerMode,
        icpVersion: icp.version,
        status: 'skipped',
        cacheHit: false,
        confidence: 0,
        costUnits: 0,
        sources: [],
        providerErrors: [],
        conflicts: [skipReason],
        scoreOutput: null,
        errorMessage: skipReason,
      });
      return;
    }

    const ttlDays = Number(this.config.get('COMPANY_FIT_CACHE_TTL_DAYS') ?? 30);
    const ttlMs = Math.max(1, ttlDays) * 24 * 60 * 60 * 1000;

    const existing = await this.records.findOne({ where: { domain } });
    if (!options.force && existing && existing.icpVersion === icp.version) {
      const ageMs = now.getTime() - existing.enrichedAt.getTime();
      if (ageMs <= ttlMs) {
        existing.lastCacheHit = true;
        existing.lastTriggerMode = triggerMode;
        await this.records.save(existing);
        await this.logRun({
          domain,
          triggerMode,
          icpVersion: icp.version,
          status: 'completed',
          cacheHit: true,
          confidence: existing.confidence,
          costUnits: 0,
          sources: existing.sourcesUsed,
          providerErrors: [],
          conflicts: [],
          scoreOutput: {
            cache: true,
            fit_score: existing.fitScore,
            fit_band: existing.fitBand,
          },
          errorMessage: null,
        });
        return;
      }
    }

    const companyRecords = await this.findDomainRecords(domain);
    const collectors = this.collectors();
    const budgetMax = Number(
      this.config.get('COMPANY_FIT_MAX_COST_UNITS') ?? 10,
    );

    const providerRuns = await this.runCollectors(
      collectors,
      {
        domain,
        records: companyRecords,
        icp,
        now,
      },
      budgetMax,
    );

    const successfulCollectors = providerRuns
      .filter(
        (
          entry,
        ): entry is {
          provider: string;
          status: 'ok';
          result: CollectorResult;
          attempts: number;
        } => entry.status === 'ok',
      )
      .map((entry) => entry.result);

    const providerErrors = providerRuns
      .filter((entry) => entry.status !== 'ok')
      .map((entry) => ({
        provider: entry.provider,
        error: entry.error,
        attempts: entry.attempts,
      }));

    const conflictMessages = providerErrors.map(
      (error) => `${error.provider}: ${error.error}`,
    );

    const companyName = this.resolveCompanyName(domain, successfulCollectors);
    const scored = computeCompanyFit({
      domain,
      companyName,
      icp,
      productRubric,
      collectors: successfulCollectors,
      conflicts: conflictMessages,
    });

    const row = existing ?? this.records.create();
    row.domain = scored.domain;
    row.companyName = scored.company_name;
    row.fitScore = scored.fit_score;
    row.fitBand = scored.fit_band;
    row.productAlignmentScore = scored.product_alignment_score;
    row.productAlignmentEvidence = scored.product_alignment_evidence;
    row.sizeScore = scored.size_score;
    row.headcountBand = scored.headcount_band;
    row.verticalScore = scored.vertical_score;
    row.verticalMatched = scored.vertical_matched;
    row.wholesalePostureScore = scored.wholesale_posture_score;
    row.wholesaleSignals = scored.wholesale_signals;
    row.techStack = scored.tech_stack;
    row.fundingStage = scored.funding_stage;
    row.contactsFromCompany = scored.contacts_from_company;
    row.contactCount = scored.contact_count;
    row.seniorityMix = scored.seniority_mix;
    row.intentSignalsAggregate = scored.intent_signals_aggregate;
    row.scoreReasoning = scored.score_reasoning;
    row.scoreDetractors = scored.score_detractors;
    row.evidenceSnippets = scored.evidence_snippets;
    row.icpVersion = icp.version;
    row.enrichedAt = now;
    row.sourcesUsed = scored.sources_used;
    row.confidence = scored.confidence;
    row.requiresReview = scored.requires_review;
    row.lastTriggerMode = triggerMode;
    row.lastCacheHit = false;

    await this.records.save(row);

    const totalCost = successfulCollectors.reduce(
      (sum, collector) => sum + collector.costUnits,
      0,
    );
    await this.logRun({
      domain,
      triggerMode,
      icpVersion: icp.version,
      status: 'completed',
      cacheHit: false,
      confidence: scored.confidence,
      costUnits: totalCost,
      sources: scored.sources_used,
      providerErrors,
      conflicts: scored.score_detractors,
      scoreOutput: {
        fit_score: scored.fit_score,
        fit_band: scored.fit_band,
        requires_review: scored.requires_review,
      },
      errorMessage: null,
    });
  }

  private collectors(): SignalCollector[] {
    return [
      this.emailMetadataCollector,
      this.emailContentCollector,
      this.linkIntelCollector,
    ];
  }

  private async resolveProductRubric(
    scrapeJobId?: string,
  ): Promise<Array<{ criterion: string; weight: number }> | undefined> {
    if (!scrapeJobId) return undefined;
    const scrapeJob = await this.scrapeJobs.findOne({
      where: { id: scrapeJobId },
    });
    if (!scrapeJob?.querySetId) return undefined;
    const querySet = await this.querySets.findOne({
      where: { id: scrapeJob.querySetId },
    });
    const rubric = querySet?.icpScoringRubric;
    if (!Array.isArray(rubric) || rubric.length === 0) return undefined;
    return rubric
      .map((row) => ({
        criterion: String(row?.criterion ?? '').trim(),
        weight: Number(row?.weight ?? 0),
      }))
      .filter(
        (row) =>
          row.criterion.length > 0 &&
          Number.isFinite(row.weight) &&
          row.weight > 0,
      );
  }

  private async runCollectors(
    collectors: SignalCollector[],
    context: CollectorContext,
    budgetMax: number,
  ): Promise<
    Array<
      | {
          provider: string;
          status: 'ok';
          result: CollectorResult;
          attempts: number;
        }
      | {
          provider: string;
          status: 'failed' | 'circuit_open' | 'budget_exceeded';
          error: string;
          attempts: number;
        }
    >
  > {
    const out: Array<
      | {
          provider: string;
          status: 'ok';
          result: CollectorResult;
          attempts: number;
        }
      | {
          provider: string;
          status: 'failed' | 'circuit_open' | 'budget_exceeded';
          error: string;
          attempts: number;
        }
    > = [];

    let spent = 0;

    await Promise.all(
      collectors.map(async (collector) => {
        if (spent + collector.costUnits > budgetMax) {
          out.push({
            provider: collector.provider,
            status: 'budget_exceeded',
            error: `Budget exceeded. max=${budgetMax}`,
            attempts: 0,
          });
          return;
        }

        if (this.isCircuitOpen(collector.provider)) {
          out.push({
            provider: collector.provider,
            status: 'circuit_open',
            error: 'Circuit breaker open due to elevated provider error rate.',
            attempts: 0,
          });
          return;
        }

        const attemptDelays = [0, 1000, 2000, 4000, 8000];
        let lastError = 'Unknown error';

        for (let attempt = 0; attempt < attemptDelays.length; attempt += 1) {
          if (attemptDelays[attempt] > 0) {
            await this.sleep(attemptDelays[attempt]);
          }

          try {
            const result = await collector.collect(context);
            spent += collector.costUnits;
            this.recordProviderResult(collector.provider, true);
            out.push({
              provider: collector.provider,
              status: 'ok',
              result,
              attempts: attempt + 1,
            });
            return;
          } catch (err) {
            lastError = err instanceof Error ? err.message : String(err);
          }
        }

        this.recordProviderResult(collector.provider, false);
        out.push({
          provider: collector.provider,
          status: 'failed',
          error: lastError,
          attempts: 5,
        });
      }),
    );

    return out;
  }

  private isCircuitOpen(provider: string): boolean {
    const existing = this.providerCircuit.get(provider);
    if (!existing) return false;
    return existing.openUntil > Date.now();
  }

  private recordProviderResult(provider: string, ok: boolean): void {
    const now = Date.now();
    const windowMs = 60_000;
    const entry = this.providerCircuit.get(provider) ?? {
      events: [],
      openUntil: 0,
    };
    entry.events.push({ ts: now, ok });
    entry.events = entry.events.filter((event) => now - event.ts <= windowMs);

    const failures = entry.events.filter((event) => !event.ok).length;
    const total = entry.events.length;
    const errorRate = total > 0 ? failures / total : 0;

    if (total >= 5 && errorRate > 0.2) {
      entry.openUntil = now + windowMs;
      this.logger.warn(
        `Provider ${provider} circuit opened for 60s (error_rate=${errorRate.toFixed(2)})`,
      );
    }

    this.providerCircuit.set(provider, entry);
  }

  private async resolveIcp(version?: string): Promise<IcpConfig> {
    if (!version) return this.getActiveIcp();
    const found = await this.icpConfigs.findOne({ where: { version } });
    if (!found) {
      throw new NotFoundException(`ICP version not found: ${version}`);
    }
    return found;
  }

  private toIcpShape(row: IcpConfig): IcpConfigShape {
    return {
      version: row.version,
      product_name: row.productName,
      target_categories: row.targetCategories,
      use_case_keywords: row.useCaseKeywords,
      target_verticals: row.targetVerticals,
      headcount_min: row.headcountMin,
      headcount_max: row.headcountMax,
      headcount_ideal_min: row.headcountIdealMin,
      headcount_ideal_max: row.headcountIdealMax,
      competitor_tools: row.competitorTools,
      compatible_tools: row.compatibleTools,
      wholesale_indicators: row.wholesaleIndicators,
      excluded_domains: row.excludedDomains,
      weights: row.weights,
    };
  }

  private senderAddress(sender: Record<string, unknown>): string | null {
    const address = String((sender as Record<string, unknown>).address ?? '')
      .trim()
      .toLowerCase();
    return address || null;
  }

  private skipReason(domain: string, excludedDomains: string[]): string | null {
    if (!domain) return 'Domain could not be normalized.';

    if (isFreemailDomain(domain)) {
      return `Skipped freemail domain: ${domain}`;
    }

    if (isDisposableDomain(domain)) {
      return `Skipped disposable domain: ${domain}`;
    }

    const excluded = new Set(this.normalizeDomainList(excludedDomains));
    const internalFromEnv = String(
      this.config.get('COMPANY_FIT_INTERNAL_DOMAINS') ?? '',
    )
      .split(',')
      .map((v) => v.trim().toLowerCase())
      .filter(Boolean);
    for (const entry of internalFromEnv) {
      excluded.add(canonicalRootDomain(entry));
    }

    const senderEmail = String(
      this.config.get('OUTREACH_SENDER_EMAIL') ??
        this.config.get('OUTREACH_FROM_EMAIL') ??
        '',
    )
      .trim()
      .toLowerCase();
    const internalSenderDomain = senderEmail
      ? extractDomainFromEmail(senderEmail)
      : null;
    if (internalSenderDomain) {
      excluded.add(canonicalRootDomain(internalSenderDomain));
    }

    if (excluded.has(domain)) {
      return `Skipped excluded/internal domain: ${domain}`;
    }

    return null;
  }

  private async discoverDomainsFromContacts(limit: number): Promise<string[]> {
    const rows = await this.emailRecords.find({
      where: { isAutomated: false },
      order: { timestampReceived: 'DESC' },
      take: limit,
    });

    const domains = rows
      .map((row) => this.senderAddress(row.sender as Record<string, unknown>))
      .filter((address): address is string => !!address)
      .map((address) => extractDomainFromEmail(address))
      .filter((domain): domain is string => !!domain)
      .map((domain) => canonicalRootDomain(domain));

    return Array.from(new Set(domains));
  }

  private async findDomainRecords(
    domain: string,
  ): Promise<EmailMessageRecord[]> {
    const rows = await this.emailRecords.find({
      where: { isAutomated: false },
      order: { timestampReceived: 'DESC' },
      take: 5000,
    });

    return rows.filter((row) => {
      const sender = this.senderAddress(row.sender as Record<string, unknown>);
      if (!sender) return false;
      const senderDomain = extractDomainFromEmail(sender);
      if (!senderDomain) return false;
      return canonicalRootDomain(senderDomain) === domain;
    });
  }

  private resolveCompanyName(
    domain: string,
    results: CollectorResult[],
  ): string {
    const hints = results
      .flatMap((result) => result.companyNameHints)
      .map((hint) => hint.trim())
      .filter(Boolean);
    if (hints.length === 0) {
      return domain;
    }

    const counts = new Map<string, number>();
    for (const hint of hints) {
      counts.set(hint, (counts.get(hint) ?? 0) + 1);
    }

    const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    return ranked[0]?.[0] ?? domain;
  }

  private validateIcpWeights(weights: UpsertIcpConfigDto['weights']): void {
    const sum =
      Number(weights.product_alignment ?? 0) +
      Number(weights.size ?? 0) +
      Number(weights.vertical ?? 0) +
      Number(weights.wholesale_posture ?? 0);

    if (Math.abs(sum - 1) > 0.00001) {
      throw new BadRequestException(
        `ICP weights must sum to 1.0. Got ${sum.toFixed(5)}`,
      );
    }
  }

  private validateIcpBands(dto: UpsertIcpConfigDto): void {
    if (dto.headcount_min > dto.headcount_max) {
      throw new BadRequestException(
        'headcount_min cannot exceed headcount_max',
      );
    }
    if (dto.headcount_ideal_min > dto.headcount_ideal_max) {
      throw new BadRequestException(
        'headcount_ideal_min cannot exceed headcount_ideal_max',
      );
    }
    if (
      dto.headcount_ideal_min < dto.headcount_min ||
      dto.headcount_ideal_max > dto.headcount_max
    ) {
      throw new BadRequestException(
        'Ideal headcount band must be inside [headcount_min, headcount_max]',
      );
    }
  }

  private normalizeTextList(values: string[]): string[] {
    return Array.from(
      new Set(
        values.map((value) => value.trim().toLowerCase()).filter(Boolean),
      ),
    );
  }

  private normalizeDomainList(values: string[]): string[] {
    return Array.from(
      new Set(
        values.map((value) => canonicalRootDomain(value)).filter(Boolean),
      ),
    );
  }

  private async logRun(args: {
    domain: string;
    triggerMode: TriggerMode;
    icpVersion: string;
    status: 'completed' | 'failed' | 'skipped';
    cacheHit: boolean;
    confidence: number;
    costUnits: number;
    sources: string[];
    providerErrors: Array<{
      provider: string;
      error: string;
      attempts: number;
    }>;
    conflicts: string[];
    scoreOutput: Record<string, unknown> | null;
    errorMessage: string | null;
  }): Promise<void> {
    const row = this.runLogs.create({
      domain: args.domain,
      triggerMode: args.triggerMode,
      icpVersion: args.icpVersion,
      status: args.status,
      cacheHit: args.cacheHit,
      confidence: confidenceRound(args.confidence),
      costUnits: Number(args.costUnits.toFixed(4)),
      sourcesConsulted: args.sources,
      providerErrors: args.providerErrors,
      conflicts: args.conflicts,
      scoreOutput: args.scoreOutput,
      errorMessage: args.errorMessage,
    });
    await this.runLogs.save(row);
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
