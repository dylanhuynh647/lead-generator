import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { InjectRepository } from '@nestjs/typeorm';
import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { In, Repository } from 'typeorm';
import { AgentRunLog } from '../entities/agent-run-log.entity';
import { Lead } from '../entities/lead.entity';
import { ProductProfile } from '../entities/product-profile.entity';
import { LeadStatus } from '../entities/enums';
import { filterCompanyBusinessEmails } from '../common/email-blocklist';
import { AiService } from '../ai/ai.service';
import { CreateLeadDto } from './dto/create-lead.dto';
import { LeadQueryDto } from './dto/lead-query.dto';
import { BulkLeadActionDto } from './dto/bulk-lead-action.dto';
import { SendTestEmailDto } from './dto/send-test-email.dto';
import { QUEUE_ENRICH } from '../queues/queue.constants';
import { SuppressionService } from '../suppression/suppression.service';

@Injectable()
export class LeadsService {
  constructor(
    @InjectRepository(Lead)
    private readonly repo: Repository<Lead>,
    @InjectRepository(AgentRunLog)
    private readonly agentRuns: Repository<AgentRunLog>,
    @InjectQueue(QUEUE_ENRICH)
    private readonly enrichQueue: Queue,
    private readonly ai: AiService,
    private readonly config: ConfigService,
    private readonly suppression: SuppressionService,
    @Optional()
    @InjectRepository(ProductProfile)
    private readonly productProfiles?: Repository<ProductProfile>,
  ) {}

  private emailComplianceProfile() {
    const companyName =
      (
        this.config.get<string>('OUTREACH_BUSINESS_NAME') ?? 'GWSConnect24'
      ).trim() || 'GWSConnect24';
    const senderName =
      (this.config.get<string>('OUTREACH_SENDER_NAME') ?? companyName).trim() ||
      companyName;
    const senderTitle =
      (
        this.config.get<string>('OUTREACH_SENDER_TITLE') ?? 'Sales Team'
      ).trim() || 'Sales Team';
    const senderEmail =
      (
        this.config.get<string>('OUTREACH_SENDER_EMAIL') ??
        this.config.get<string>('OUTREACH_FROM_EMAIL') ??
        'contact@example.com'
      ).trim() || 'contact@example.com';
    const phone =
      (
        this.config.get<string>('OUTREACH_PHONE') ?? '+1 (000) 000-0000'
      ).trim() || '+1 (000) 000-0000';
    const website =
      (
        this.config.get<string>('OUTREACH_WEBSITE') ??
        'https://www.gwsconnect24.com'
      ).trim() || 'https://www.gwsconnect24.com';
    const postalAddress =
      (
        this.config.get<string>('OUTREACH_POSTAL_ADDRESS') ??
        '123 Main St, Toronto, ON, Canada'
      ).trim() || '123 Main St, Toronto, ON, Canada';
    const catalogueUrl =
      (
        this.config.get<string>('OUTREACH_CATALOGUE_URL') ??
        'https://www.gwsconnect24.com/'
      ).trim() || 'https://www.gwsconnect24.com/';
    const bookCallUrl =
      (
        this.config.get<string>('OUTREACH_BOOK_CALL_URL') ??
        'https://www.gwsconnect24.com/book-a-demo'
      ).trim() || 'https://www.gwsconnect24.com/book-a-demo';
    const unsubscribeEmail =
      (
        this.config.get<string>('OUTREACH_UNSUBSCRIBE_EMAIL') ?? senderEmail
      ).trim() || senderEmail;
    const appBaseUrl =
      (
        this.config.get<string>('APP_PUBLIC_URL') ??
        this.config.get<string>('PUBLIC_API_URL') ??
        this.config.get<string>('API_PUBLIC_URL') ??
        'http://localhost:3001'
      ).trim() || 'http://localhost:3001';
    const configuredUnsubscribeUrl = (
      this.config.get<string>('OUTREACH_UNSUBSCRIBE_URL') ?? ''
    ).trim();
    const fallbackUnsubscribeUrl = `${appBaseUrl.replace(/\/+$/, '')}/suppression/unsubscribe?email={{email}}`;
    const rawUnsubscribeUrl =
      (
        configuredUnsubscribeUrl &&
        !/^https?:\/\/(?:www\.)?example\.com(?:\/|$)/i.test(
          configuredUnsubscribeUrl,
        )
          ? configuredUnsubscribeUrl
          : fallbackUnsubscribeUrl
      ).trim() || fallbackUnsubscribeUrl;
    const unsubscribeUrl = rawUnsubscribeUrl.includes('{{email}}')
      ? rawUnsubscribeUrl
      : `${rawUnsubscribeUrl}${rawUnsubscribeUrl.includes('?') ? '&' : '?'}email={{email}}`;
    const unsubscribeText = unsubscribeUrl
      ? `Unsubscribe: ${unsubscribeUrl}`
      : `To unsubscribe from future messages, reply with "unsubscribe" or email ${unsubscribeEmail}.`;

    return {
      companyName,
      senderName,
      senderTitle,
      senderEmail,
      phone,
      website,
      postalAddress,
      catalogueUrl,
      bookCallUrl,
      unsubscribeUrl,
      unsubscribeText,
    };
  }

  private extractHostCandidate(raw: string): string | null {
    const value = raw.trim();
    if (!value) return null;

    const withScheme = /^https?:\/\//i.test(value) ? value : `https://${value}`;
    try {
      return new URL(withScheme).hostname;
    } catch {
      return null;
    }
  }

  private pickDomainLabel(host: string): string {
    const parts = host
      .replace(/^www\./i, '')
      .toLowerCase()
      .split('.')
      .filter(Boolean);
    if (!parts.length) return host;
    if (parts.length === 1) return parts[0];

    const generic = new Set([
      'co',
      'com',
      'net',
      'org',
      'io',
      'biz',
      'info',
      'gov',
      'edu',
      'ac',
    ]);
    for (let i = parts.length - 2; i >= 0; i -= 1) {
      if (!generic.has(parts[i])) {
        return parts[i];
      }
    }

    return parts[0];
  }

  private toDisplayCompanyName(raw: string): string {
    const cleaned = raw
      .replace(/[-_]+/g, ' ')
      .replace(/\b(?:incorporated|corporation)\b/gi, (match) =>
        match.toLowerCase() === 'incorporated' ? 'Inc' : 'Corp',
      )
      .replace(/\s+/g, ' ')
      .trim();
    if (!cleaned) return cleaned;

    const minorWords = new Set(['and', 'or', 'of', 'the', 'for', 'to']);
    return cleaned
      .split(' ')
      .map((part, index) => {
        const normalized = part.toLowerCase();
        if (/^\d+$/.test(part)) return part;
        if (index > 0 && minorWords.has(normalized)) return normalized;
        if (/^[a-z]{1,3}$/i.test(part) && part === part.toUpperCase())
          return part;
        return `${normalized.charAt(0).toUpperCase()}${normalized.slice(1)}`;
      })
      .join(' ');
  }

  private normalizeCompanyName(raw: string): string {
    const value = raw.trim().replace(/\s+/g, ' ');
    if (!value) return value;

    const host = this.extractHostCandidate(value);
    if (host) {
      const label = this.pickDomainLabel(host);
      return this.toDisplayCompanyName(label);
    }

    const domainLike = value.replace(/^www\./i, '').toLowerCase();
    if (/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/i.test(domainLike)) {
      const label = this.pickDomainLabel(domainLike);
      return this.toDisplayCompanyName(label);
    }

    const stripped = value
      .replace(
        /^(?:about us|contact us|get in touch|official site|homepage|about|contact|home|welcome)\s*[:|\-–—]?\s+/i,
        '',
      )
      .replace(
        /\s*[:|\-–—]\s*(?:about us|contact us|get in touch|official site|homepage|about|contact|home|welcome)$/i,
        '',
      )
      .replace(/\.(?:com|ca|net|org|io|co|biz|info)\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim();

    const slugLike =
      /[-_]/.test(stripped) || stripped === stripped.toLowerCase();
    return slugLike ? this.toDisplayCompanyName(stripped) : stripped;
  }

  private companyIdentityTokens(value: string): string[] {
    const stopWords = new Set([
      'about',
      'and',
      'apparel',
      'buy',
      'canada',
      'canadian',
      'ca',
      'clothing',
      'co',
      'com',
      'company',
      'contact',
      'corp',
      'corporation',
      'for',
      'home',
      'inc',
      'ltd',
      'llc',
      'official',
      'online',
      'products',
      'shop',
      'store',
      'supplier',
      'the',
      'wholesale',
      'www',
    ]);
    return value
      .toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9]+/g, ' ')
      .split(/\s+/)
      .map((token) => token.trim())
      .filter((token) => token.length >= 3 && !stopWords.has(token));
  }

  private companyNameMatchesUrlIdentity(name: string, urlName: string): boolean {
    const nameTokens = this.companyIdentityTokens(name);
    const urlTokens = this.companyIdentityTokens(urlName);
    if (!nameTokens.length || !urlTokens.length) return true;
    return urlTokens.some((urlToken) =>
      nameTokens.some(
        (nameToken) =>
          nameToken === urlToken ||
          nameToken.includes(urlToken) ||
          urlToken.includes(nameToken),
      ),
    );
  }

  private looksLikePageTitleInsteadOfCompany(value: string): boolean {
    const normalized = value.trim().toLowerCase();
    if (!normalized) return false;
    if (normalized.split(/\s+/).length >= 5) return true;
    return /\b(best|top|near me|reviews?|guide|buyers? guide|buying guide|sale|deals?|shop|collection|collections|category|categories|products?|suppliers?|wholesalers?|distributors?|retailers?|companies|stores?|shirts?|apparel|clothing)\b/i.test(
      normalized,
    );
  }

  private resolveCompanyName(dto: CreateLeadDto): string {
    const providedName = this.normalizeCompanyName(dto.companyName);
    const urlHint = this.normalizeCompanyName(
      dto.domain?.trim() || dto.sourceUrl || '',
    );

    if (
      !this.isValidCompanyName(providedName) &&
      this.isValidCompanyName(urlHint)
    ) {
      return urlHint;
    }

    const rawProvided = dto.companyName.trim();
    const providedLooksLikeUrl =
      /^https?:\/\//i.test(rawProvided) || /www\./i.test(rawProvided);
    const providedLooksNoisy =
      rawProvided.split(/\s+/).length > 8 || /[|]/.test(rawProvided);

    if (
      (providedLooksLikeUrl || providedLooksNoisy) &&
      this.isValidCompanyName(urlHint)
    ) {
      return urlHint;
    }

    if (
      this.isValidCompanyName(urlHint) &&
      !this.companyNameMatchesUrlIdentity(providedName, urlHint) &&
      this.looksLikePageTitleInsteadOfCompany(rawProvided)
    ) {
      return urlHint;
    }

    return providedName || urlHint;
  }

  private isValidCompanyName(value: string): boolean {
    const normalized = value.trim().toLowerCase();
    if (!normalized || normalized.length < 2) return false;
    const blocked = new Set([
      'home',
      'about',
      'contact',
      'search results',
      'listing',
      'directory',
      'unknown',
      'www',
      'app',
      'shop',
      'store',
      'portal',
      'website',
    ]);
    if (blocked.has(normalized)) return false;
    if (/(best|top|near me|find .* near me)/i.test(normalized)) return false;
    return true;
  }

  private hostnameFromUrlLike(value: string | null | undefined): string | null {
    const raw = String(value ?? '').trim();
    if (!raw) return null;
    try {
      const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
      return new URL(withScheme).hostname.toLowerCase().replace(/^www\./, '');
    } catch {
      const host = raw
        .replace(/^https?:\/\//i, '')
        .split(/[/?#]/)[0]
        .trim()
        .toLowerCase()
        .replace(/^www\./, '');
      return /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/i.test(host) ? host : null;
    }
  }

  private locationWithDomainFallback(dto: CreateLeadDto, domain: string | null): string | null {
    const location = dto.location?.trim();
    if (location) return location;

    const hosts = [
      this.hostnameFromUrlLike(domain),
      this.hostnameFromUrlLike(dto.sourceUrl),
      this.hostnameFromUrlLike(dto.contactUrl),
    ].filter((host): host is string => !!host);

    return hosts.some((host) => host.endsWith('.ca')) ? 'Canada' : null;
  }

  async create(
    dto: CreateLeadDto,
    options?: { skipEnrichmentQueue?: boolean },
  ): Promise<Lead> {
    const domain = dto.domain?.trim().toLowerCase() || null;
    const rawEmails = filterCompanyBusinessEmails(
      dto.emails,
      domain ?? dto.sourceUrl,
    );
    const emails = await this.suppression.filterAllowedEmails(rawEmails);
    const resolvedCompanyName = this.resolveCompanyName(dto);
    const normalizedCompanyLabel =
      this.normalizeCompanyName(resolvedCompanyName);
    if (!this.isValidCompanyName(normalizedCompanyLabel)) {
      throw new BadRequestException('Lead must map to a real company');
    }
    if (rawEmails.length > 0 && emails.length === 0) {
      throw new BadRequestException('Lead email is on the do-not-contact list');
    }
    if (!emails.length && !dto.contactUrl?.trim()) {
      throw new BadRequestException(
        'Lead must include at least one contact signal (business email or contact URL)',
      );
    }
    const normalizedCompanyName = normalizedCompanyLabel.toLowerCase();
    const resolvedLocation = this.locationWithDomainFallback(dto, domain);
    const mergeCandidateOfId = await this.findDuplicateMergeTarget(
      normalizedCompanyName,
      domain,
      emails,
    );
    const hasInlineScore = typeof dto.score === 'number';

    if (mergeCandidateOfId) {
      const existing = await this.repo.findOne({
        where: { id: mergeCandidateOfId },
      });
      if (existing) {
        const incomingScore = hasInlineScore
          ? Math.max(0, Math.min(100, dto.score!))
          : null;
        existing.emails = await this.suppression.filterAllowedEmails(
          Array.from(new Set([...existing.emails, ...emails])),
        );
        if (dto.productName?.trim()) {
          existing.productName = dto.productName.trim();
        }
        if (!existing.domain && domain) existing.domain = domain;
        if (!existing.contactUrl && dto.contactUrl)
          existing.contactUrl = dto.contactUrl;
        if (!existing.location && resolvedLocation) {
          existing.location = resolvedLocation;
        }
        if (!existing.consentBasisUrl && dto.consentBasisUrl) {
          existing.consentBasisUrl = dto.consentBasisUrl;
        }
        if (!existing.summary && (dto.summary || dto.initialSummary)) {
          existing.summary =
            dto.summary?.trim() || dto.initialSummary?.trim() || null;
        }
        if (incomingScore != null) {
          existing.score = Math.max(existing.score ?? 0, incomingScore);
          existing.enrichedAt = new Date();
        }
        existing.updatedAt = new Date();
        await this.repo.save(existing);
        return existing;
      }
    }

    const lead = this.repo.create({
      companyName: normalizedCompanyLabel,
      productName: dto.productName?.trim() || null,
      domain,
      industry: dto.industry ?? null,
      location: resolvedLocation,
      sourceUrl: dto.sourceUrl,
      sourceType: dto.sourceType,
      emails,
      consentBasisUrl: dto.consentBasisUrl ?? dto.sourceUrl,
      contactUrl: dto.contactUrl ?? null,
      status: LeadStatus.PENDING_REVIEW,
      scrapedAt: new Date(),
      summary: dto.summary?.trim() || dto.initialSummary?.trim() || null,
      score: hasInlineScore ? Math.max(0, Math.min(100, dto.score!)) : null,
      poorFitSignals: dto.poorFitSignals ?? null,
      enrichedAt: hasInlineScore ? new Date() : null,
      tags: [],
      jurisdiction: dto.jurisdiction ?? null,
      isDuplicate: !!mergeCandidateOfId,
      mergeCandidateOfId,
    });
    const saved = await this.repo.save(lead);
    if (!options?.skipEnrichmentQueue && !hasInlineScore) {
      await this.enrichQueue.add(
        'enrich-lead',
        { leadId: saved.id },
        { jobId: `enrich-${saved.id}` },
      );
    }
    return saved;
  }

  private async findDuplicateMergeTarget(
    normalizedCompanyName: string,
    domain: string | null,
    emails: string[],
  ): Promise<string | null> {
    if (domain) {
      const byDomain = await this.repo.findOne({
        where: { domain },
        order: { createdAt: 'ASC' },
      });
      if (byDomain) return byDomain.id;
    }
    if (emails.length) {
      const byEmail = await this.repo
        .createQueryBuilder('l')
        .where('l.emails && :emails::text[]', { emails })
        .orderBy('l.createdAt', 'ASC')
        .getOne();
      if (byEmail) return byEmail.id;
    }

    if (normalizedCompanyName) {
      const byCompany = await this.repo
        .createQueryBuilder('l')
        .where('LOWER(l.companyName) = :company', {
          company: normalizedCompanyName,
        })
        .orderBy('l.createdAt', 'ASC')
        .getOne();
      if (byCompany) return byCompany.id;
    }

    return null;
  }

  async findFiltered(q: LeadQueryDto): Promise<Lead[]> {
    const qb = this.repo.createQueryBuilder('l').orderBy('l.createdAt', 'DESC');
    if (q.status) qb.andWhere('l.status = :status', { status: q.status });
    if (q.productName)
      qb.andWhere('l.productName ILIKE :productName', {
        productName: `%${q.productName}%`,
      });
    if (q.industry)
      qb.andWhere('l.industry ILIKE :industry', {
        industry: `%${q.industry}%`,
      });
    if (q.location)
      qb.andWhere('l.location ILIKE :loc', { loc: `%${q.location}%` });
    if (q.scoreMin != null)
      qb.andWhere('l.score >= :smin', { smin: q.scoreMin });
    if (q.scoreMax != null)
      qb.andWhere('l.score <= :smax', { smax: q.scoreMax });
    if (q.source) qb.andWhere('l.sourceType = :st', { st: q.source });
    if (q.dateFrom)
      qb.andWhere('l.scrapedAt >= :df', { df: new Date(q.dateFrom) });
    if (q.dateTo) qb.andWhere('l.scrapedAt <= :dt', { dt: new Date(q.dateTo) });
    const leads = await qb.getMany();
    return this.stripSuppressedEmails(leads);
  }

  async findOne(id: string): Promise<Lead> {
    const lead = await this.repo.findOne({ where: { id } });
    if (!lead) throw new NotFoundException('Lead not found');
    return (await this.stripSuppressedEmails([lead]))[0];
  }

  private async stripSuppressedEmails(leads: Lead[]): Promise<Lead[]> {
    const suppressed = await this.suppression.suppressedEmailSet();
    return leads.map((lead) => ({
      ...lead,
      emails: lead.emails.filter(
        (email) => !suppressed.has(email.trim().toLowerCase()),
      ),
    }));
  }

  async updateStatus(id: string, status: LeadStatus): Promise<Lead> {
    const lead = await this.findOne(id);
    lead.status = status;
    return this.repo.save(lead);
  }

  async updateTags(id: string, tags: string[]): Promise<Lead> {
    const lead = await this.findOne(id);
    lead.tags = tags.map((t) => t.trim()).filter(Boolean);
    return this.repo.save(lead);
  }

  async bulkAction(dto: BulkLeadActionDto): Promise<{ updated: number }> {
    let count = 0;
    for (const id of dto.ids) {
      const lead = await this.repo.findOne({ where: { id } });
      if (!lead) continue;
      if (dto.action === 'delete') {
        await this.repo.remove(lead);
        count++;
        continue;
      }
      if (dto.action === 'approve') lead.status = LeadStatus.APPROVED;
      if (dto.action === 'reject') lead.status = LeadStatus.REJECTED;
      await this.repo.save(lead);
      count++;
    }
    return { updated: count };
  }

  async reEnrich(id: string): Promise<void> {
    await this.findOne(id);
    await this.enrichQueue.add(
      'enrich-lead',
      { leadId: id, force: true },
      { jobId: `enrich-${id}-${Date.now()}` },
    );
  }

  async reEnrichAll(): Promise<{ queued: number }> {
    const leads = await this.repo.find({ select: { id: true } });
    if (!leads.length) {
      return { queued: 0 };
    }

    await this.enrichQueue.add(
      'enrich-lead',
      { leadIds: leads.map((lead) => lead.id), force: true },
      { jobId: `enrich-batch-${Date.now()}` },
    );

    return { queued: leads.length };
  }

  async listExportRows(): Promise<
    Array<{
      companyName: string;
      domain: string | null;
      emails: string[];
      industry: string | null;
      location: string | null;
      score: number | null;
      sourceUrl: string;
      consentBasisUrl: string | null;
      contactUrl: string | null;
      scrapedAt: string;
    }>
  > {
    const suppressed = await this.suppression.suppressedEmailSet();
    const leads = await this.repo.find({
      where: { status: LeadStatus.APPROVED },
      order: { createdAt: 'ASC' },
    });
    const rows = leads
      .filter((l) => !l.emails.some((e) => suppressed.has(e.toLowerCase())))
      .map((l) => ({
        companyName: l.companyName,
        domain: l.domain,
        emails: l.emails,
        industry: l.industry,
        location: l.location,
        score: l.score,
        sourceUrl: l.sourceUrl,
        consentBasisUrl: l.consentBasisUrl,
        contactUrl: l.contactUrl,
        scrapedAt: l.scrapedAt.toISOString(),
      }));
    return rows;
  }

  async findAgentRuns(leadId: string, limit = 25): Promise<AgentRunLog[]> {
    const capped = Math.max(1, Math.min(200, Number(limit) || 25));
    return this.agentRuns.find({
      where: { leadId },
      order: { createdAt: 'DESC' },
      take: capped,
    });
  }

  private async productDetailsByName(
    productNames: Array<string | null | undefined>,
  ): Promise<Map<string, ProductProfile>> {
    if (!this.productProfiles) return new Map();
    const names = Array.from(
      new Set(
        productNames
          .map((name) => name?.trim())
          .filter((name): name is string => !!name),
      ),
    );
    if (!names.length) return new Map();

    const rows = await this.productProfiles.find({
      where: { productName: In(names) },
      order: { updatedAt: 'DESC' },
    });
    const byName = new Map<string, ProductProfile>();
    for (const row of rows) {
      const key = row.productName.trim().toLowerCase();
      if (!byName.has(key)) byName.set(key, row);
    }
    return byName;
  }

  async createEmailDrafts(leadIds: string[]): Promise<{
    drafts: Array<{
      leadId: string;
      subject: string;
      body: string;
      recipients: string[];
    }>;
  }> {
    const ids = Array.from(
      new Set((leadIds ?? []).map((id) => String(id).trim()).filter(Boolean)),
    );
    if (!ids.length) {
      throw new BadRequestException('leadIds is required');
    }

    const selected = await this.repo.find({ where: { id: In(ids) } });
    const byId = new Map(selected.map((lead) => [lead.id, lead]));
    const ordered = ids
      .map((id) => byId.get(id))
      .filter((lead): lead is Lead => !!lead);

    if (!ordered.length) {
      throw new BadRequestException('No matching leads found');
    }

    const suppressed = await this.suppression.suppressedEmailSet();
    const draftInputs = ordered.map((lead) => ({
      lead,
      emails: lead.emails.filter(
        (email) => !suppressed.has(email.trim().toLowerCase()),
      ),
    }));
    const blocked = draftInputs.find((row) => row.emails.length === 0);
    if (blocked) {
      throw new BadRequestException(
        `${blocked.lead.companyName} has no sendable email recipients after do-not-contact filtering.`,
      );
    }

    const productDetails = await this.productDetailsByName(
      draftInputs.map(({ lead }) => lead.productName),
    );

    const drafts = await this.ai.generateEmailDraftsBatch(
      draftInputs.map(({ lead, emails }) => ({
        leadId: lead.id,
        companyName: lead.companyName,
        productName: lead.productName,
        industry: lead.industry,
        location: lead.location,
        summary: lead.summary,
        contactUrl: lead.contactUrl,
        emails,
        productDetails:
          productDetails.get(lead.productName?.trim().toLowerCase() ?? '') ??
          null,
      })),
      this.emailComplianceProfile(),
    );

    return {
      drafts: drafts.map((draft) => ({
        ...draft,
        body: this.applyRecipientUnsubscribeLink(
          draft.body,
          draft.recipients[0],
        ),
      })),
    };
  }

  async testSendEmails(dto: SendTestEmailDto): Promise<{
    dryRun: true;
    sent: number;
    batches: Array<{
      leadId: string;
      companyName: string;
      recipients: string[];
      status: 'queued_for_test';
    }>;
  }> {
    const leadIds = Array.from(
      new Set(dto.leadIds.map((id) => id.trim()).filter(Boolean)),
    );
    const recipients = Array.from(
      new Set(
        dto.recipients
          .map((email) => email.trim().toLowerCase())
          .filter(Boolean),
      ),
    );
    if (!leadIds.length || !recipients.length) {
      throw new BadRequestException('leadIds and recipients are required');
    }

    const invalidRecipient = recipients.find(
      (email) => !this.isAllowedTestRecipient(email),
    );
    if (invalidRecipient) {
      throw new BadRequestException(
        `Test email recipient ${invalidRecipient} is not in an allowed test domain.`,
      );
    }

    const allowedRecipients =
      await this.suppression.filterAllowedEmails(recipients);
    if (allowedRecipients.length !== recipients.length) {
      throw new BadRequestException(
        'One or more test recipients are on the do-not-contact list.',
      );
    }

    const leads = await this.repo.find({ where: { id: In(leadIds) } });
    const byId = new Map(leads.map((lead) => [lead.id, lead]));
    const missing = leadIds.find((id) => !byId.has(id));
    if (missing) {
      throw new BadRequestException(`Lead ${missing} was not found`);
    }

    const batches = leadIds.map((id) => {
      const lead = byId.get(id)!;
      if (lead.status !== LeadStatus.APPROVED) {
        throw new BadRequestException(
          `Lead ${lead.companyName} must be approved before test sending.`,
        );
      }
      return {
        leadId: lead.id,
        companyName: lead.companyName,
        recipients: allowedRecipients,
        status: 'queued_for_test' as const,
      };
    });

    return {
      dryRun: true,
      sent: batches.reduce((sum, row) => sum + row.recipients.length, 0),
      batches,
    };
  }

  private isAllowedTestRecipient(email: string): boolean {
    const allowedDomains = String(
      this.config.get('TEST_EMAIL_ALLOWED_DOMAINS') ??
        'example.com,example.org,test.com,test.local',
    )
      .split(',')
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean);
    const domain = email.split('@')[1]?.toLowerCase() ?? '';
    return allowedDomains.some(
      (allowed) => domain === allowed || domain.endsWith(`.${allowed}`),
    );
  }

  private applyRecipientUnsubscribeLink(body: string, email?: string): string {
    const normalized = email?.trim().toLowerCase();
    if (!normalized) return body;
    const profile = this.emailComplianceProfile();
    const encoded = encodeURIComponent(normalized);
    const unsubscribeUrl = profile.unsubscribeUrl.replace(
      '{{email}}',
      encoded,
    );
    const unsubscribeText = `Unsubscribe: ${unsubscribeUrl}`;
    if (/^unsubscribe:/im.test(body)) {
      return body.replace(/^unsubscribe:.*$/im, unsubscribeText);
    }
    return `${body.trim()}\n\n${unsubscribeText}`;
  }

  static toCsv(
    rows: Awaited<ReturnType<LeadsService['listExportRows']>>,
  ): string {
    const headers = [
      'company_name',
      'domain',
      'emails',
      'industry',
      'location',
      'score',
      'source_url',
      'consent_basis_url',
      'contact_url',
      'date_collected',
    ];
    const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const lines = [headers.join(',')];
    for (const r of rows) {
      lines.push(
        [
          esc(r.companyName),
          esc(r.domain ?? ''),
          esc(r.emails.join(';')),
          esc(r.industry ?? ''),
          esc(r.location ?? ''),
          r.score ?? '',
          esc(r.sourceUrl),
          esc(r.consentBasisUrl ?? ''),
          esc(r.contactUrl ?? ''),
          esc(r.scrapedAt),
        ].join(','),
      );
    }
    return lines.join('\n');
  }
}
