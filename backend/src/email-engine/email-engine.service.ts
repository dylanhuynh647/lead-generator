import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectQueue } from '@nestjs/bullmq';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash } from 'crypto';
import {
  AddressObject,
  Attachment,
  EmailAddress,
  ParsedMail,
  simpleParser,
} from 'mailparser';
import TurndownService = require('turndown');
import { Queue } from 'bullmq';
import { Repository } from 'typeorm';
import { EmailEngineJob } from '../entities/email-engine-job.entity';
import { EmailMessageRecord } from '../entities/email-message-record.entity';
import { EmailEngineJobMode, EmailEngineJobStatus } from '../entities/enums';
import { EmailBatchScrapeDto } from './dto/email-batch-scrape.dto';
import { EmailCrawlDto } from './dto/email-crawl.dto';
import { EmailMapDto } from './dto/email-map.dto';
import { EmailRecordQueryDto } from './dto/email-record-query.dto';
import { EmailSourceDto } from './dto/email-source.dto';
import { EmailAdapterFactory } from './adapters/adapter.factory';
import { RawEmailMessage } from './adapters/source-adapter.interface';
import {
  QUEUE_EMAIL_ENGINE,
  EmailEngineQueuePayload,
} from './email-engine.queue';
import {
  companyFitJobId,
  CompanyFitQueuePayload,
  QUEUE_COMPANY_FIT,
} from '../company-fit/company-fit.queue';
import {
  CrawlJobConfig,
  EmailAddressRef,
  EmailEngineJobResponse,
  EmailEntities,
  EmailLink,
  EmailMapRecord,
  EmailRecordOutput,
  EmailRecipientRef,
  EmailSourceConfig,
} from './email-engine.types';

type NormalizedCrawlConfig = {
  dateStart: Date | null;
  dateEnd: Date | null;
  folderInclude: string[];
  folderExclude: string[];
  senderAllowlist: string[];
  senderBlocklist: string[];
  maxMessages: number | null;
  maxThreadDepth: number;
  concurrency: number;
  extractAttachments: boolean;
  extractionSchema: Record<string, unknown> | null;
  webhookUrl: string | null;
  cacheTtlMs: number;
};

type DiscoveryResult = {
  queue: EmailMapRecord[];
  duplicatesRemoved: number;
  aliasesDetected: number;
  sourceErrors: Array<{ source_id: string; error: string }>;
};

@Injectable()
export class EmailEngineService {
  private readonly logger = new Logger(EmailEngineService.name);
  private readonly markdown = new TurndownService({
    headingStyle: 'atx',
    bulletListMarker: '-',
  });

  constructor(
    private readonly configService: ConfigService,
    private readonly adapterFactory: EmailAdapterFactory,
    @InjectRepository(EmailEngineJob)
    private readonly jobs: Repository<EmailEngineJob>,
    @InjectRepository(EmailMessageRecord)
    private readonly records: Repository<EmailMessageRecord>,
    @InjectQueue(QUEUE_EMAIL_ENGINE)
    private readonly emailQueue: Queue<EmailEngineQueuePayload>,
    @InjectQueue(QUEUE_COMPANY_FIT)
    private readonly companyFitQueue: Queue<CompanyFitQueuePayload>,
  ) {}

  async map(dto: EmailMapDto): Promise<Record<string, unknown>> {
    const config = this.normalizeConfig(dto);
    const discovery = await this.discover(dto.sources, config, true);

    return {
      status: 'ok',
      total_discovered: discovery.queue.length + discovery.duplicatesRemoved,
      total_queued: discovery.queue.length,
      duplicates_removed: discovery.duplicatesRemoved,
      aliases_detected: discovery.aliasesDetected,
      queue: discovery.queue,
      source_errors: discovery.sourceErrors,
    };
  }

  async createCrawlJob(dto: EmailCrawlDto): Promise<EmailEngineJobResponse> {
    const config = this.normalizeConfig(dto);
    const discovery = await this.discover(dto.sources, config, true);

    const row = this.jobs.create({
      mode: EmailEngineJobMode.CRAWL,
      status: EmailEngineJobStatus.QUEUED,
      config: this.configForStorage(config),
      sources: dto.sources.map((source) => this.normalizeSource(source)),
      totalDiscovered: discovery.queue.length,
      totalQueued: discovery.queue.length,
      completed: 0,
      skipped: 0,
      failed: 0,
      creditsUsed: 0,
      startedAt: null,
      completedAt: null,
      estimatedCompletion: null,
      errorLog: null,
      data: {
        cursor: 0,
        pending: discovery.queue,
        source_errors: discovery.sourceErrors,
        duplicates_removed: discovery.duplicatesRemoved,
        aliases_detected: discovery.aliasesDetected,
      },
    });

    const saved = await this.jobs.save(row);
    await this.enqueueJob(saved.id);
    return this.toJobResponse(saved);
  }

  async batchScrape(
    dto: EmailBatchScrapeDto,
  ): Promise<Record<string, unknown>> {
    const config = this.normalizeConfig(dto);

    if (dto.message_ids.length <= 100) {
      const source = this.normalizeSource(dto.source);
      const records = await this.scrapeMessageList(
        source,
        dto.message_ids,
        dto.provider_message_keys ?? [],
        config,
      );
      return {
        status: 'completed',
        mode: EmailEngineJobMode.BATCH_SCRAPE,
        completed: records.length,
        data: records,
      };
    }

    const row = this.jobs.create({
      mode: EmailEngineJobMode.BATCH_SCRAPE,
      status: EmailEngineJobStatus.QUEUED,
      config: this.configForStorage(config),
      sources: [this.normalizeSource(dto.source)],
      totalDiscovered: dto.message_ids.length,
      totalQueued: dto.message_ids.length,
      completed: 0,
      skipped: 0,
      failed: 0,
      creditsUsed: 0,
      startedAt: null,
      completedAt: null,
      estimatedCompletion: null,
      errorLog: null,
      data: {
        cursor: 0,
        message_ids: dto.message_ids,
        provider_message_keys: dto.provider_message_keys ?? [],
      },
    });

    const saved = await this.jobs.save(row);
    await this.enqueueJob(saved.id);

    return this.toJobResponse(saved);
  }

  async getJob(id: string): Promise<EmailEngineJobResponse> {
    const row = await this.jobs.findOne({ where: { id } });
    if (!row) {
      throw new NotFoundException('Email engine job not found');
    }
    return this.toJobResponse(row);
  }

  async pauseJob(id: string): Promise<EmailEngineJobResponse> {
    const row = await this.jobs.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Email engine job not found');

    if (
      row.status === EmailEngineJobStatus.RUNNING ||
      row.status === EmailEngineJobStatus.QUEUED
    ) {
      row.status = EmailEngineJobStatus.PAUSED;
      await this.jobs.save(row);
    }

    return this.toJobResponse(row);
  }

  async resumeJob(id: string): Promise<EmailEngineJobResponse> {
    const row = await this.jobs.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Email engine job not found');

    if (row.status === EmailEngineJobStatus.PAUSED) {
      row.status = EmailEngineJobStatus.QUEUED;
      row.completedAt = null;
      row.errorLog = null;
      await this.jobs.save(row);
      await this.enqueueJob(row.id);
    }

    return this.toJobResponse(row);
  }

  async cancelJob(id: string): Promise<EmailEngineJobResponse> {
    const row = await this.jobs.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Email engine job not found');

    row.status = EmailEngineJobStatus.CANCELLED;
    row.completedAt = new Date();
    await this.jobs.save(row);
    return this.toJobResponse(row);
  }

  async listRecords(
    query: EmailRecordQueryDto,
  ): Promise<Record<string, unknown>> {
    const limit = query.limit ?? 200;
    const rows = await this.records.find({
      order: { timestampReceived: 'DESC' },
      take: limit,
    });

    const filtered = rows.filter((row) => {
      if (query.sender) {
        const sender = String(row.sender?.address ?? '').toLowerCase();
        if (!sender.includes(query.sender.toLowerCase())) return false;
      }
      if (query.domain) {
        const sender = String(row.sender?.address ?? '').toLowerCase();
        if (!sender.endsWith(`@${query.domain.toLowerCase()}`)) return false;
      }
      if (query.thread_id && row.threadId !== query.thread_id) return false;
      if (query.intent_label && !row.intentLabels.includes(query.intent_label))
        return false;

      const received = row.timestampReceived?.getTime() ?? 0;
      if (query.start) {
        const start = Date.parse(query.start);
        if (!Number.isNaN(start) && received < start) return false;
      }
      if (query.end) {
        const end = Date.parse(query.end);
        if (!Number.isNaN(end) && received > end) return false;
      }
      return true;
    });

    return {
      total: filtered.length,
      data: filtered.map((row) => this.toRecordOutput(row)),
    };
  }

  async executeQueuedJob(emailJobId: string): Promise<void> {
    const row = await this.jobs.findOne({ where: { id: emailJobId } });
    if (!row) {
      this.logger.warn(`Email engine job not found: ${emailJobId}`);
      return;
    }

    if (
      row.status === EmailEngineJobStatus.CANCELLED ||
      row.status === EmailEngineJobStatus.COMPLETED
    ) {
      return;
    }

    row.status = EmailEngineJobStatus.RUNNING;
    row.startedAt = row.startedAt ?? new Date();
    row.errorLog = null;
    await this.jobs.save(row);

    try {
      if (row.mode === EmailEngineJobMode.CRAWL) {
        await this.runCrawlJob(row.id);
      } else {
        await this.runBatchJob(row.id);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const failed = await this.jobs.findOne({ where: { id: row.id } });
      if (failed) {
        failed.status = EmailEngineJobStatus.FAILED;
        failed.errorLog = message;
        failed.completedAt = new Date();
        await this.jobs.save(failed);
      }
      throw err;
    }
  }

  private async runCrawlJob(jobId: string): Promise<void> {
    let row = await this.mustGetJob(jobId);
    const pending = this.pendingFromJobData(row);
    let cursor = this.cursorFromJobData(row);

    const sourceById = new Map<string, EmailSourceConfig>();
    for (const source of row.sources) {
      const id = String(source.id ?? '');
      if (!id) continue;
      sourceById.set(id, source as EmailSourceConfig);
    }

    while (cursor < pending.length) {
      row = await this.mustGetJob(jobId);
      if (
        row.status === EmailEngineJobStatus.PAUSED ||
        row.status === EmailEngineJobStatus.CANCELLED
      ) {
        return;
      }

      const next = pending[cursor];
      const source = sourceById.get(next.source_account);
      if (!source) {
        row.failed += 1;
        row.creditsUsed += 1;
        cursor += 1;
        row.data = this.withCursor(row.data, cursor);
        row.estimatedCompletion = this.estimateCompletion(row, pending.length);
        await this.jobs.save(row);
        continue;
      }

      try {
        const adapter = this.adapterFactory.resolve(source.type);
        const raw = await this.fetchWithBackoff(
          source,
          next.provider_message_key,
          adapter.fetchRawMessage.bind(adapter),
        );
        await this.extractAndStore(raw, this.storageConfig(row.config));
        row.completed += 1;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        row.failed += 1;
        this.logger.warn(
          `Email crawl failed for ${next.message_id}: ${message}`,
        );
      }

      row.creditsUsed += 1;
      cursor += 1;
      row.data = this.withCursor(row.data, cursor);
      row.estimatedCompletion = this.estimateCompletion(row, pending.length);
      await this.jobs.save(row);
      await this.emitWebhook(row, 'progress');
    }

    row.status = EmailEngineJobStatus.COMPLETED;
    row.completedAt = new Date();
    row.estimatedCompletion = row.completedAt;
    await this.jobs.save(row);
    await this.emitWebhook(row, 'completed');
  }

  private async runBatchJob(jobId: string): Promise<void> {
    let row = await this.mustGetJob(jobId);
    const source = (row.sources[0] ?? null) as EmailSourceConfig | null;
    if (!source) {
      throw new Error('Batch job source missing');
    }

    const data = (row.data ?? {}) as Record<string, unknown>;
    const messageIds = Array.isArray(data.message_ids)
      ? data.message_ids.map(String)
      : [];
    const providerKeys = Array.isArray(data.provider_message_keys)
      ? data.provider_message_keys.map(String)
      : [];

    const adapter = this.adapterFactory.resolve(source.type);
    const resolvedProviderKeys =
      providerKeys.length === messageIds.length
        ? providerKeys
        : await this.resolveProviderKeys(
            source,
            messageIds,
            adapter.map.bind(adapter),
          );

    let cursor = this.cursorFromJobData(row);
    while (cursor < messageIds.length) {
      row = await this.mustGetJob(jobId);
      if (
        row.status === EmailEngineJobStatus.PAUSED ||
        row.status === EmailEngineJobStatus.CANCELLED
      ) {
        return;
      }

      const providerMessageKey = resolvedProviderKeys[cursor] ?? null;
      if (!providerMessageKey) {
        row.skipped += 1;
        row.creditsUsed += 1;
        cursor += 1;
        row.data = this.withCursor(row.data, cursor);
        row.estimatedCompletion = this.estimateCompletion(
          row,
          messageIds.length,
        );
        await this.jobs.save(row);
        continue;
      }

      try {
        const raw = await this.fetchWithBackoff(
          source,
          providerMessageKey,
          adapter.fetchRawMessage.bind(adapter),
        );
        await this.extractAndStore(raw, this.storageConfig(row.config));
        row.completed += 1;
      } catch {
        row.failed += 1;
      }

      row.creditsUsed += 1;
      cursor += 1;
      row.data = this.withCursor(row.data, cursor);
      row.estimatedCompletion = this.estimateCompletion(row, messageIds.length);
      await this.jobs.save(row);
      await this.emitWebhook(row, 'progress');
    }

    row.status = EmailEngineJobStatus.COMPLETED;
    row.completedAt = new Date();
    row.estimatedCompletion = row.completedAt;
    await this.jobs.save(row);
    await this.emitWebhook(row, 'completed');
  }

  private async discover(
    rawSources: EmailSourceDto[],
    config: NormalizedCrawlConfig,
    incremental: boolean,
  ): Promise<DiscoveryResult> {
    const seen = new Set<string>();
    const aliasGroups = new Map<string, Set<string>>();
    const sourceErrors: Array<{ source_id: string; error: string }> = [];
    const queue: EmailMapRecord[] = [];
    let duplicatesRemoved = 0;

    for (const sourceDto of rawSources) {
      const source = this.normalizeSource(sourceDto);
      try {
        const adapter = this.adapterFactory.resolve(source.type);
        const incrementalAfter = incremental
          ? await this.getIncrementalAfter(source, config)
          : null;
        const records = await adapter.map({
          source,
          config: this.adapterConfig(config),
          incrementalAfter,
        });

        for (const record of records) {
          if (!this.shouldInclude(record, config)) continue;
          const key = `${record.source_account}::${record.message_id}`;
          if (seen.has(key)) {
            duplicatesRemoved += 1;
            continue;
          }
          seen.add(key);

          const aliasGroup =
            aliasGroups.get(record.message_id) ?? new Set<string>();
          aliasGroup.add(record.source_account);
          aliasGroups.set(record.message_id, aliasGroup);
          queue.push(record);
        }
      } catch (err) {
        sourceErrors.push({
          source_id: source.id,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    queue.sort((a, b) => {
      if (b.priority_score !== a.priority_score)
        return b.priority_score - a.priority_score;
      if (b.thread_depth !== a.thread_depth)
        return b.thread_depth - a.thread_depth;
      return Date.parse(b.timestamp) - Date.parse(a.timestamp);
    });

    const capped = config.maxMessages
      ? queue.slice(0, config.maxMessages)
      : queue;
    const aliasesDetected = Array.from(aliasGroups.values()).filter(
      (group) => group.size > 1,
    ).length;

    return {
      queue: capped,
      duplicatesRemoved,
      aliasesDetected,
      sourceErrors,
    };
  }

  private async scrapeMessageList(
    source: EmailSourceConfig,
    messageIds: string[],
    providerKeys: string[],
    config: NormalizedCrawlConfig,
  ): Promise<EmailRecordOutput[]> {
    const adapter = this.adapterFactory.resolve(source.type);
    const keys =
      providerKeys.length === messageIds.length
        ? providerKeys
        : await this.resolveProviderKeys(
            source,
            messageIds,
            adapter.map.bind(adapter),
          );

    const out: EmailRecordOutput[] = [];
    for (let i = 0; i < messageIds.length; i += 1) {
      const providerMessageKey = keys[i] ?? null;
      if (!providerMessageKey) continue;

      const raw = await this.fetchWithBackoff(
        source,
        providerMessageKey,
        adapter.fetchRawMessage.bind(adapter),
      );
      const extracted = await this.extractAndStore(raw, config);
      out.push(extracted);
    }
    return out;
  }

  private async resolveProviderKeys(
    source: EmailSourceConfig,
    messageIds: string[],
    mapFn: (input: {
      source: EmailSourceConfig;
      config: CrawlJobConfig;
      incrementalAfter?: Date | null;
    }) => Promise<EmailMapRecord[]>,
  ): Promise<string[]> {
    const listed = await mapFn({
      source,
      config: {
        folder_exclude: [],
        folder_include: [],
        sender_allowlist: [],
        sender_blocklist: [],
      },
      incrementalAfter: null,
    });

    const byMessageId = new Map<string, string>();
    for (const row of listed) {
      byMessageId.set(row.message_id, row.provider_message_key);
    }

    return messageIds.map((id) => byMessageId.get(id) ?? '');
  }

  private async fetchWithBackoff(
    source: EmailSourceConfig,
    providerMessageKey: string,
    fetchFn: (input: {
      source: EmailSourceConfig;
      providerMessageKey: string;
    }) => Promise<RawEmailMessage>,
  ): Promise<RawEmailMessage> {
    const delays = [0, 1000, 2000, 4000, 8000];
    let lastError: unknown = null;

    for (let attempt = 0; attempt < delays.length; attempt += 1) {
      if (delays[attempt] > 0) {
        await this.sleep(delays[attempt]);
      }
      try {
        return await fetchFn({ source, providerMessageKey });
      } catch (err) {
        lastError = err;
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error('Failed to fetch raw message');
  }

  private async extractAndStore(
    raw: RawEmailMessage,
    config: NormalizedCrawlConfig,
  ): Promise<EmailRecordOutput> {
    const cached = await this.getCached(
      raw.sourceAccount,
      raw.messageId,
      config.cacheTtlMs,
    );
    if (cached) {
      return cached;
    }

    const parsed = await simpleParser(raw.raw);
    const extracted = this.extractRecord(parsed, raw, config);
    await this.saveRecord(extracted, raw, config.cacheTtlMs);
    return extracted;
  }

  private extractRecord(
    parsed: ParsedMail,
    raw: RawEmailMessage,
    config: NormalizedCrawlConfig,
  ): EmailRecordOutput {
    const text = this.cleanText(parsed.text ?? '');
    const html = parsed.html ? String(parsed.html) : '';
    const markdown = html ? this.cleanText(this.markdown.turndown(html)) : text;
    const subject = this.normalizeSubject(parsed.subject ?? '');

    const sender = this.toSender(parsed, raw.sourceAccount);
    const recipients = this.toRecipients(parsed);
    const links = this.extractLinks(html, `${text}\n${markdown}`);
    const intentLabels = this.detectIntentLabels(
      subject,
      `${text}\n${markdown}`,
    );
    const entities = this.extractEntities(parsed, `${text}\n${markdown}`);
    const customFields = this.extractCustomFields(
      `${text}\n${markdown}`,
      config.extractionSchema,
    );
    const isAutomated = this.isAutomatedMessage(
      parsed,
      subject,
      sender.address,
    );
    const language = this.detectLanguage(`${subject}\n${text}`);

    const attachments = parsed.attachments.map((attachment: Attachment) => {
      const entry: {
        name: string;
        mime_type: string;
        size: number;
        content?: string;
      } = {
        name: attachment.filename ?? 'attachment',
        mime_type: attachment.contentType,
        size: attachment.size,
      };
      if (config.extractAttachments) {
        entry.content = attachment.content.toString('base64');
      }
      return entry;
    });

    const statusCode = text.length > 0 || markdown.length > 0 ? 200 : 206;

    return {
      message_id: raw.messageId,
      thread_id: raw.threadId,
      source_account: raw.sourceAccount,
      folder_path: raw.folderPath,
      timestamp_sent: raw.sentAt ? raw.sentAt.toISOString() : null,
      timestamp_received: raw.receivedAt.toISOString(),
      sender,
      recipients,
      subject,
      body_text: text,
      body_markdown: markdown,
      links,
      attachments,
      intent_labels: intentLabels,
      entities,
      custom_fields: customFields,
      is_automated: isAutomated,
      language,
      status_code: statusCode,
      provider_message_key: raw.providerMessageKey,
    };
  }

  private toSender(parsed: ParsedMail, sourceAccount: string): EmailAddressRef {
    const first = parsed.from?.value?.[0];
    const address = (first?.address ?? 'unknown@unknown.local').toLowerCase();
    return {
      address,
      display_name: first?.name ?? null,
      canonical_id: this.canonicalId(address, sourceAccount),
    };
  }

  private toRecipients(parsed: ParsedMail): EmailRecipientRef[] {
    const out: EmailRecipientRef[] = [];
    for (const value of this.addressValues(parsed.to)) {
      if (!value.address) continue;
      out.push({ address: value.address.toLowerCase(), role: 'to' });
    }
    for (const value of this.addressValues(parsed.cc)) {
      if (!value.address) continue;
      out.push({ address: value.address.toLowerCase(), role: 'cc' });
    }
    for (const value of this.addressValues(parsed.bcc)) {
      if (!value.address) continue;
      out.push({ address: value.address.toLowerCase(), role: 'bcc' });
    }
    return out;
  }

  private extractLinks(html: string, text: string): EmailLink[] {
    const out: EmailLink[] = [];
    const add = (url: string, anchor: string): void => {
      const clean = url.trim();
      if (!/^https?:\/\//i.test(clean) && !/^mailto:/i.test(clean)) return;
      if (
        out.some(
          (existing) =>
            existing.url === clean && existing.anchor_text === anchor,
        )
      )
        return;

      let type: EmailLink['type'] = 'web';
      if (/^mailto:/i.test(clean)) type = 'mailto';
      if (/unsubscribe/i.test(clean)) type = 'unsubscribe';
      if (/calendar|ics|meet|teams|zoom/i.test(clean)) type = 'calendar';
      if (/\.pdf|\.docx?|\.pptx?|drive\.google|dropbox|sharepoint/i.test(clean))
        type = 'doc';

      out.push({ url: clean, anchor_text: anchor.trim(), type });
    };

    const htmlRegex = /<a[^>]*href=["']([^"']+)["'][^>]*>(.*?)<\/a>/gis;
    let htmlMatch: RegExpExecArray | null = htmlRegex.exec(html);
    while (htmlMatch) {
      const anchor =
        htmlMatch[2]
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim() || htmlMatch[1];
      add(htmlMatch[1], anchor);
      htmlMatch = htmlRegex.exec(html);
    }

    const textRegex = /(https?:\/\/[^\s)]+|mailto:[^\s)]+)/gi;
    let textMatch: RegExpExecArray | null = textRegex.exec(text);
    while (textMatch) {
      add(textMatch[1], textMatch[1]);
      textMatch = textRegex.exec(text);
    }

    return out;
  }

  private detectIntentLabels(subject: string, text: string): string[] {
    const haystack = `${subject}\n${text}`.toLowerCase();
    const intents: Array<{ label: string; regex: RegExp }> = [
      {
        label: 'meeting_request',
        regex: /meeting|calendar invite|schedule a call|book time/,
      },
      { label: 'follow_up', regex: /follow up|checking in|just following/ },
      { label: 'introduction', regex: /intro|introduction|nice to e-meet/ },
      { label: 'pricing', regex: /pricing|quote|proposal|cost|budget/ },
      {
        label: 'support_escalation',
        regex: /urgent|escalat|incident|outage|sev[1-4]/,
      },
    ];

    return intents
      .filter((entry) => entry.regex.test(haystack))
      .map((entry) => entry.label);
  }

  private extractEntities(parsed: ParsedMail, text: string): EmailEntities {
    const people = [
      ...new Set(
        [
          ...this.addressValues(parsed.from)
            .map((v) => v.name)
            .filter(Boolean),
          ...this.addressValues(parsed.to)
            .map((v) => v.name)
            .filter(Boolean),
          ...this.addressValues(parsed.cc)
            .map((v) => v.name)
            .filter(Boolean),
        ].map((name) => String(name).trim()),
      ),
    ];

    const orgs = [
      ...new Set(
        [
          ...this.addressValues(parsed.from).map((v) =>
            this.addressDomain(v.address ?? ''),
          ),
          ...this.addressValues(parsed.to).map((v) =>
            this.addressDomain(v.address ?? ''),
          ),
          ...this.addressValues(parsed.cc).map((v) =>
            this.addressDomain(v.address ?? ''),
          ),
        ].filter((v) => v.length > 0),
      ),
    ];

    const dateRegex =
      /\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4}|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b/gi;
    const phoneRegex = /\+?\d[\d\s().-]{7,}\d/g;
    const locationRegex =
      /\b(?:toronto|vancouver|montreal|calgary|ottawa|new york|london|paris|berlin)\b/gi;

    const dates = Array.from(
      new Set((text.match(dateRegex) ?? []).map((v) => v.trim())),
    );
    const phones = Array.from(
      new Set((text.match(phoneRegex) ?? []).map((v) => v.trim())),
    );
    const locations = Array.from(
      new Set((text.match(locationRegex) ?? []).map((v) => v.trim())),
    );

    return {
      people,
      orgs,
      dates,
      locations,
      phones,
    };
  }

  private extractCustomFields(
    text: string,
    schema: Record<string, unknown> | null,
  ): Record<string, unknown> {
    if (!schema) return {};

    const properties = schema.properties;
    if (!properties || typeof properties !== 'object') return {};

    const out: Record<string, unknown> = {};
    for (const key of Object.keys(properties as Record<string, unknown>)) {
      const regex = new RegExp(
        `${this.escapeRegExp(key)}\\s*[:=-]\\s*(.+)`,
        'i',
      );
      const match = text.match(regex);
      if (match && match[1]) {
        out[key] = match[1].split('\n')[0].trim();
      }
    }

    return out;
  }

  private isAutomatedMessage(
    parsed: ParsedMail,
    subject: string,
    senderAddress: string,
  ): boolean {
    const autoSubmitted = String(
      parsed.headers.get('auto-submitted') ?? '',
    ).toLowerCase();
    const precedence = String(
      parsed.headers.get('precedence') ?? '',
    ).toLowerCase();
    const listId = String(parsed.headers.get('list-id') ?? '').toLowerCase();
    if (autoSubmitted && autoSubmitted !== 'no') return true;
    if (precedence.includes('bulk') || precedence.includes('list')) return true;
    if (listId.length > 0) return true;
    if (
      /newsletter|receipt|invoice|notification|do not reply|noreply|no-reply/i.test(
        subject,
      )
    )
      return true;
    if (/noreply|no-reply|donotreply/i.test(senderAddress)) return true;
    return false;
  }

  private detectLanguage(text: string): string {
    const latin = (text.match(/[a-z]/gi) ?? []).length;
    const all = (text.match(/[\p{L}]/gu) ?? []).length;
    if (all === 0) return 'und';
    if (latin / all > 0.6) return 'en';
    return 'und';
  }

  private normalizeSubject(raw: string): string {
    return raw
      .replace(/^(\s*(re|fwd?)\s*:\s*)+/i, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private cleanText(raw: string): string {
    const decoded = raw
      .replace(/=\?UTF-8\?Q\?/gi, '')
      .replace(/\?=/g, '')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>');

    const lines = decoded.split(/\r?\n/);
    const kept: string[] = [];
    let quoteDepth = 0;
    for (const line of lines) {
      const trimmed = line.trim();
      if (/^on\s.+wrote:$/i.test(trimmed)) {
        quoteDepth += 1;
      }
      if (quoteDepth > 2) {
        continue;
      }
      if (/^>/.test(trimmed) && quoteDepth >= 2) {
        continue;
      }
      if (/^--\s*$/.test(trimmed)) {
        break;
      }
      kept.push(line);
    }

    return kept
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  private shouldInclude(
    record: EmailMapRecord,
    config: NormalizedCrawlConfig,
  ): boolean {
    const timestamp = Date.parse(record.timestamp);
    if (config.dateStart && timestamp < config.dateStart.getTime())
      return false;
    if (config.dateEnd && timestamp > config.dateEnd.getTime()) return false;

    if (record.thread_depth > config.maxThreadDepth) return false;

    const folder = record.folder_path.toLowerCase();
    if (
      config.folderExclude.length > 0 &&
      this.matchesAnyGlob(folder, config.folderExclude)
    )
      return false;
    if (
      config.folderInclude.length > 0 &&
      !this.matchesAnyGlob(folder, config.folderInclude)
    )
      return false;

    const sender = record.sender.toLowerCase();
    const senderDomain = this.addressDomain(sender);

    if (config.senderAllowlist.length > 0) {
      const allowed = config.senderAllowlist.some(
        (entry) =>
          sender.includes(entry) ||
          senderDomain === entry ||
          senderDomain.endsWith(`.${entry}`),
      );
      if (!allowed) return false;
    }

    if (
      config.senderBlocklist.some(
        (entry) =>
          sender.includes(entry) ||
          senderDomain === entry ||
          senderDomain.endsWith(`.${entry}`),
      )
    ) {
      return false;
    }

    return true;
  }

  private normalizeConfig(input: CrawlJobConfig): NormalizedCrawlConfig {
    const senderBlockDefaults = [
      'mailchimp.com',
      'sendgrid.net',
      'amazonses.com',
      'constantcontact.com',
    ];
    const folderExcludeDefaults = ['spam', 'trash', 'sent'];

    const dateStart = input.date_range?.start
      ? new Date(input.date_range.start)
      : null;
    const dateEnd = input.date_range?.end
      ? new Date(input.date_range.end)
      : null;

    return {
      dateStart: Number.isNaN(dateStart?.getTime() ?? NaN) ? null : dateStart,
      dateEnd: Number.isNaN(dateEnd?.getTime() ?? NaN) ? null : dateEnd,
      folderInclude: (input.folder_include ?? [])
        .map((v) => v.toLowerCase().trim())
        .filter(Boolean),
      folderExclude: (input.folder_exclude ?? folderExcludeDefaults)
        .map((v) => v.toLowerCase().trim())
        .filter(Boolean),
      senderAllowlist: (input.sender_allowlist ?? [])
        .map((v) => v.toLowerCase().trim())
        .filter(Boolean),
      senderBlocklist: (input.sender_blocklist ?? senderBlockDefaults)
        .map((v) => v.toLowerCase().trim())
        .filter(Boolean),
      maxMessages:
        typeof input.max_messages === 'number'
          ? Math.max(1, input.max_messages)
          : null,
      maxThreadDepth:
        typeof input.max_thread_depth === 'number'
          ? Math.max(1, input.max_thread_depth)
          : 10,
      concurrency:
        typeof input.concurrency === 'number'
          ? Math.max(1, input.concurrency)
          : 5,
      extractAttachments: input.extract_attachments === true,
      extractionSchema: input.extraction_schema ?? null,
      webhookUrl: input.webhook_url?.trim() ?? null,
      cacheTtlMs:
        typeof input.cache_ttl_ms === 'number'
          ? Math.max(0, input.cache_ttl_ms)
          : 172_800_000,
    };
  }

  private configForStorage(
    config: NormalizedCrawlConfig,
  ): Record<string, unknown> {
    return {
      date_range: {
        start: config.dateStart ? config.dateStart.toISOString() : null,
        end: config.dateEnd ? config.dateEnd.toISOString() : null,
      },
      folder_include: config.folderInclude,
      folder_exclude: config.folderExclude,
      sender_allowlist: config.senderAllowlist,
      sender_blocklist: config.senderBlocklist,
      max_messages: config.maxMessages,
      max_thread_depth: config.maxThreadDepth,
      concurrency: config.concurrency,
      extract_attachments: config.extractAttachments,
      extraction_schema: config.extractionSchema,
      webhook_url: config.webhookUrl,
      cache_ttl_ms: config.cacheTtlMs,
    };
  }

  private storageConfig(raw: Record<string, unknown>): NormalizedCrawlConfig {
    return this.normalizeConfig(raw as CrawlJobConfig);
  }

  private adapterConfig(config: NormalizedCrawlConfig): CrawlJobConfig {
    return {
      date_range: {
        start: config.dateStart ? config.dateStart.toISOString() : undefined,
        end: config.dateEnd ? config.dateEnd.toISOString() : undefined,
      },
      folder_include: config.folderInclude,
      folder_exclude: config.folderExclude,
      sender_allowlist: config.senderAllowlist,
      sender_blocklist: config.senderBlocklist,
      max_messages: config.maxMessages ?? undefined,
      max_thread_depth: config.maxThreadDepth,
      concurrency: config.concurrency,
      extract_attachments: config.extractAttachments,
      extraction_schema: config.extractionSchema ?? undefined,
      webhook_url: config.webhookUrl ?? undefined,
      cache_ttl_ms: config.cacheTtlMs,
    };
  }

  private normalizeSource(
    source: EmailSourceDto | EmailSourceConfig,
  ): EmailSourceConfig {
    const id = String(source.id ?? '').trim();
    if (!id) {
      throw new BadRequestException('source.id is required');
    }
    const connection = source.connection ?? {};
    if (!connection || typeof connection !== 'object') {
      throw new BadRequestException(
        `source.connection is required for source ${id}`,
      );
    }

    return {
      id,
      type: source.type,
      connection: connection as Record<string, unknown>,
    };
  }

  private matchesAnyGlob(value: string, patterns: string[]): boolean {
    return patterns.some((pattern) => this.matchGlob(value, pattern));
  }

  private matchGlob(value: string, pattern: string): boolean {
    const escaped = pattern
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*\*/g, '::DOUBLE_STAR::')
      .replace(/\*/g, '[^/]*')
      .replace(/::DOUBLE_STAR::/g, '.*')
      .replace(/\?/g, '.');
    const re = new RegExp(`^${escaped}$`, 'i');
    return re.test(value);
  }

  private addressDomain(address: string): string {
    const at = address.lastIndexOf('@');
    if (at < 0) return '';
    return address.slice(at + 1).toLowerCase();
  }

  private canonicalId(address: string, sourceAccount: string): string {
    return createHash('sha1')
      .update(`${sourceAccount}:${address}`)
      .digest('hex');
  }

  private pendingFromJobData(row: EmailEngineJob): EmailMapRecord[] {
    const data = (row.data ?? {}) as Record<string, unknown>;
    const pending = data.pending;
    if (!Array.isArray(pending)) return [];
    return pending as EmailMapRecord[];
  }

  private cursorFromJobData(row: EmailEngineJob): number {
    const data = (row.data ?? {}) as Record<string, unknown>;
    const cursor = Number(data.cursor ?? 0);
    if (!Number.isFinite(cursor) || cursor < 0) return 0;
    return Math.trunc(cursor);
  }

  private withCursor(
    data: Record<string, unknown> | null,
    cursor: number,
  ): Record<string, unknown> {
    const current = (data ?? {}) as Record<string, unknown>;
    return {
      ...current,
      cursor,
    };
  }

  private estimateCompletion(row: EmailEngineJob, total: number): Date | null {
    if (!row.startedAt) return null;
    const done = row.completed + row.failed + row.skipped;
    if (done <= 0 || total <= done) return null;

    const elapsed = Date.now() - row.startedAt.getTime();
    const perItem = elapsed / done;
    const remaining = Math.max(0, total - done);
    return new Date(Date.now() + remaining * perItem);
  }

  private toJobResponse(row: EmailEngineJob): EmailEngineJobResponse {
    return {
      job_id: row.id,
      mode: row.mode,
      status: row.status,
      total_discovered: row.totalDiscovered,
      total_queued: row.totalQueued,
      completed: row.completed,
      skipped: row.skipped,
      failed: row.failed,
      credits_used: row.creditsUsed,
      started_at: row.startedAt ? row.startedAt.toISOString() : null,
      estimated_completion: row.estimatedCompletion
        ? row.estimatedCompletion.toISOString()
        : null,
      completed_at: row.completedAt ? row.completedAt.toISOString() : null,
      data: row.data,
      error_log: row.errorLog,
    };
  }

  private async enqueueJob(jobId: string): Promise<void> {
    await this.emailQueue.add('email-engine-job', { emailJobId: jobId });
  }

  private async mustGetJob(id: string): Promise<EmailEngineJob> {
    const row = await this.jobs.findOne({ where: { id } });
    if (!row) throw new Error(`Email job ${id} no longer exists`);
    return row;
  }

  private async getIncrementalAfter(
    source: EmailSourceConfig,
    config: NormalizedCrawlConfig,
  ): Promise<Date | null> {
    const latest = await this.records
      .createQueryBuilder('r')
      .select('MAX(r.timestampReceived)', 'max')
      .where('r.sourceAccount = :sourceAccount', { sourceAccount: source.id })
      .andWhere('r.sourceType = :sourceType', { sourceType: source.type })
      .getRawOne<{ max: Date | null }>();

    if (!latest?.max) return null;

    const overlapMs = Number(
      this.configService.get('EMAIL_ENGINE_INCREMENTAL_LOOKBACK_MS') ??
        86_400_000,
    );
    const candidate = new Date(
      new Date(latest.max).getTime() - Math.max(0, overlapMs),
    );

    if (config.dateStart && candidate < config.dateStart)
      return config.dateStart;
    return candidate;
  }

  private async getCached(
    sourceAccount: string,
    messageId: string,
    cacheTtlMs: number,
  ): Promise<EmailRecordOutput | null> {
    if (cacheTtlMs <= 0) return null;
    const now = new Date();
    const existing = await this.records.findOne({
      where: { sourceAccount, messageId },
    });

    if (!existing) return null;
    if (existing.expiresAt.getTime() < now.getTime()) return null;
    return this.toRecordOutput(existing);
  }

  private async saveRecord(
    record: EmailRecordOutput,
    raw: RawEmailMessage,
    cacheTtlMs: number,
  ): Promise<void> {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + Math.max(0, cacheTtlMs));
    const existing = await this.records.findOne({
      where: {
        sourceAccount: record.source_account,
        messageId: record.message_id,
      },
    });

    const row = existing ?? this.records.create();
    row.messageId = record.message_id;
    row.threadId = record.thread_id;
    row.sourceAccount = record.source_account;
    row.sourceType = raw.sourceType;
    row.folderPath = record.folder_path;
    row.timestampSent = record.timestamp_sent
      ? new Date(record.timestamp_sent)
      : null;
    row.timestampReceived = record.timestamp_received
      ? new Date(record.timestamp_received)
      : null;
    row.sender = record.sender;
    row.recipients = record.recipients;
    row.subject = record.subject;
    row.bodyText = record.body_text;
    row.bodyMarkdown = record.body_markdown;
    row.links = record.links;
    row.attachments = record.attachments;
    row.intentLabels = record.intent_labels;
    row.entities = record.entities;
    row.customFields = record.custom_fields;
    row.isAutomated = record.is_automated;
    row.language = record.language;
    row.statusCode = record.status_code;
    row.providerMessageKey = record.provider_message_key;
    row.contentHash = createHash('sha1').update(raw.raw).digest('hex');
    row.expiresAt = expiresAt;

    await this.records.save(row);

    if (!row.isAutomated) {
      try {
        await this.companyFitQueue.add(
          'company-fit',
          {
            mode: 'real_time',
            recordId: row.id,
            senderAddress: String(
              (row.sender as Record<string, unknown>).address ?? '',
            ),
            senderCanonicalId: String(
              (row.sender as Record<string, unknown>).canonical_id ?? '',
            ),
            timestampReceived: row.timestampReceived
              ? row.timestampReceived.toISOString()
              : new Date().toISOString(),
          },
          {
            jobId: companyFitJobId(
              'real_time',
              `${row.sourceAccount}:${row.messageId}`,
            ),
          },
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.logger.warn(
          `Unable to enqueue company-fit real_time enrichment for ${row.id}: ${message}`,
        );
      }
    }
  }

  private toRecordOutput(row: EmailMessageRecord): EmailRecordOutput {
    return {
      message_id: row.messageId,
      thread_id: row.threadId,
      source_account: row.sourceAccount,
      folder_path: row.folderPath ?? 'INBOX',
      timestamp_sent: row.timestampSent
        ? row.timestampSent.toISOString()
        : null,
      timestamp_received: row.timestampReceived
        ? row.timestampReceived.toISOString()
        : null,
      sender: row.sender as EmailAddressRef,
      recipients: row.recipients as EmailRecipientRef[],
      subject: row.subject,
      body_text: row.bodyText ?? '',
      body_markdown: row.bodyMarkdown ?? '',
      links: row.links as EmailLink[],
      attachments: row.attachments as Array<{
        name: string;
        mime_type: string;
        size: number;
        content?: string;
      }>,
      intent_labels: row.intentLabels,
      entities: row.entities as EmailEntities,
      custom_fields: row.customFields,
      is_automated: row.isAutomated,
      language: row.language,
      status_code: row.statusCode,
      provider_message_key: row.providerMessageKey ?? '',
    };
  }

  private async emitWebhook(row: EmailEngineJob, event: string): Promise<void> {
    const cfg = this.storageConfig(row.config);
    if (!cfg.webhookUrl) return;

    const body = {
      event,
      ...this.toJobResponse(row),
    };

    try {
      await fetch(cfg.webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Webhook delivery failed for job ${row.id}: ${message}`);
    }
  }

  private escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  private addressValues(
    raw: AddressObject | AddressObject[] | undefined,
  ): EmailAddress[] {
    if (!raw) return [];
    const groups = Array.isArray(raw) ? raw : [raw];
    const out: EmailAddress[] = [];
    for (const group of groups) {
      out.push(...group.value);
    }
    return out;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
