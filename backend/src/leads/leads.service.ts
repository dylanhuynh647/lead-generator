import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { InjectRepository } from '@nestjs/typeorm';
import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { In, Repository } from 'typeorm';
import { AgentRunLog } from '../entities/agent-run-log.entity';
import { Lead } from '../entities/lead.entity';
import { LeadStatus } from '../entities/enums';
import { filterBusinessEmails } from '../common/email-blocklist';
import { AiService } from '../ai/ai.service';
import { CreateLeadDto } from './dto/create-lead.dto';
import { LeadQueryDto } from './dto/lead-query.dto';
import { BulkLeadActionDto } from './dto/bulk-lead-action.dto';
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
  ) {}

  private emailComplianceProfile() {
    const senderName = (this.config.get<string>('OUTREACH_BUSINESS_NAME') ?? 'GWSConnect24').trim() || 'GWSConnect24';
    const senderEmail =
      (this.config.get<string>('OUTREACH_SENDER_EMAIL') ?? this.config.get<string>('OUTREACH_FROM_EMAIL') ?? 'contact@example.com').trim() ||
      'contact@example.com';
    const postalAddress =
      (this.config.get<string>('OUTREACH_POSTAL_ADDRESS') ?? '123 Main St, Toronto, ON, Canada').trim() ||
      '123 Main St, Toronto, ON, Canada';
    const unsubscribeUrl = (this.config.get<string>('OUTREACH_UNSUBSCRIBE_URL') ?? '').trim();
    const unsubscribeEmail =
      (this.config.get<string>('OUTREACH_UNSUBSCRIBE_EMAIL') ?? senderEmail).trim() || senderEmail;
    const unsubscribeText = unsubscribeUrl
      ? `To unsubscribe from future messages, use: ${unsubscribeUrl}`
      : `To unsubscribe from future messages, reply with "unsubscribe" or email ${unsubscribeEmail}.`;

    return {
      senderName,
      senderEmail,
      postalAddress,
      unsubscribeText,
    };
  }

  private normalizeCompanyName(raw: string): string {
    const value = raw.trim().replace(/\s+/g, ' ');
    if (!value) return value;

    const domainLike = value.replace(/^www\./i, '').toLowerCase();
    if (/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/i.test(domainLike)) {
      const withoutTld = domainLike.replace(/\.[a-z]{2,}$/i, '');
      const label = withoutTld.split('.').pop() ?? withoutTld;
      return label
        .replace(/[-_]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    }

    return value.replace(/\.(?:com|ca|net|org|io|co|biz|info)\b/gi, '').replace(/\s+/g, ' ').trim();
  }

  async create(dto: CreateLeadDto, options?: { skipEnrichmentQueue?: boolean }): Promise<Lead> {
    const emails = filterBusinessEmails(dto.emails);
    const domain = dto.domain?.trim().toLowerCase() || null;
    const normalizedCompanyName = this.normalizeCompanyName(dto.companyName).toLowerCase();
    const mergeCandidateOfId = await this.findDuplicateMergeTarget(normalizedCompanyName, domain, emails);
    const hasInlineScore = typeof dto.score === 'number';

    if (mergeCandidateOfId) {
      const existing = await this.repo.findOne({ where: { id: mergeCandidateOfId } });
      if (existing) {
        const incomingScore = hasInlineScore ? Math.max(0, Math.min(100, dto.score!)) : null;
        existing.emails = Array.from(new Set([...existing.emails, ...emails]));
        if (!existing.domain && domain) existing.domain = domain;
        if (!existing.contactUrl && dto.contactUrl) existing.contactUrl = dto.contactUrl;
        if (!existing.consentBasisUrl && dto.consentBasisUrl) {
          existing.consentBasisUrl = dto.consentBasisUrl;
        }
        if (!existing.summary && (dto.summary || dto.initialSummary)) {
          existing.summary = dto.summary?.trim() || dto.initialSummary?.trim() || null;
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
      companyName: this.normalizeCompanyName(dto.companyName),
      productName: dto.productName?.trim() || null,
      domain,
      industry: dto.industry ?? null,
      location: dto.location ?? null,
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
      await this.enrichQueue.add('enrich-lead', { leadId: saved.id }, { jobId: `enrich-${saved.id}` });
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
        .where('LOWER(l.companyName) = :company', { company: normalizedCompanyName })
        .orderBy('l.createdAt', 'ASC')
        .getOne();
      if (byCompany) return byCompany.id;
    }

    return null;
  }

  async findFiltered(q: LeadQueryDto): Promise<Lead[]> {
    const qb = this.repo.createQueryBuilder('l').orderBy('l.createdAt', 'DESC');
    if (q.status) qb.andWhere('l.status = :status', { status: q.status });
    if (q.productName) qb.andWhere('l.productName ILIKE :productName', { productName: `%${q.productName}%` });
    if (q.industry) qb.andWhere('l.industry ILIKE :industry', { industry: `%${q.industry}%` });
    if (q.location) qb.andWhere('l.location ILIKE :loc', { loc: `%${q.location}%` });
    if (q.scoreMin != null) qb.andWhere('l.score >= :smin', { smin: q.scoreMin });
    if (q.scoreMax != null) qb.andWhere('l.score <= :smax', { smax: q.scoreMax });
    if (q.source) qb.andWhere('l.sourceType = :st', { st: q.source });
    if (q.dateFrom) qb.andWhere('l.scrapedAt >= :df', { df: new Date(q.dateFrom) });
    if (q.dateTo) qb.andWhere('l.scrapedAt <= :dt', { dt: new Date(q.dateTo) });
    return qb.getMany();
  }

  async findOne(id: string): Promise<Lead> {
    const lead = await this.repo.findOne({ where: { id } });
    if (!lead) throw new NotFoundException('Lead not found');
    return lead;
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

  async createEmailDrafts(leadIds: string[]): Promise<{ drafts: Array<{ leadId: string; subject: string; body: string; recipients: string[] }> }> {
    const ids = Array.from(new Set((leadIds ?? []).map((id) => String(id).trim()).filter(Boolean)));
    if (!ids.length) {
      throw new BadRequestException('leadIds is required');
    }

    const selected = await this.repo.find({ where: { id: In(ids) } });
    const byId = new Map(selected.map((lead) => [lead.id, lead]));
    const ordered = ids.map((id) => byId.get(id)).filter((lead): lead is Lead => !!lead);

    if (!ordered.length) {
      throw new BadRequestException('No matching leads found');
    }

    const drafts = await this.ai.generateEmailDraftsBatch(
      ordered.map((lead) => ({
        leadId: lead.id,
        companyName: lead.companyName,
        productName: lead.productName,
        industry: lead.industry,
        location: lead.location,
        summary: lead.summary,
        emails: lead.emails,
      })),
      this.emailComplianceProfile(),
    );

    return { drafts };
  }

  static toCsv(rows: Awaited<ReturnType<LeadsService['listExportRows']>>): string {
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
