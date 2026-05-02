import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Lead } from '../../entities/lead.entity';
import { ProductProfile } from '../../entities/product-profile.entity';
import { QUEUE_ENRICH, EnrichLeadPayload } from '../queue.constants';
import { AiService } from '../../ai/ai.service';

const ENRICH_WORKER_CONCURRENCY = Math.max(
  1,
  Math.min(8, Number(process.env.ENRICH_WORKER_CONCURRENCY ?? 1) || 1),
);
const ENRICH_REUSE_WINDOW_HOURS = Math.max(
  0,
  Number(process.env.ENRICH_REUSE_WINDOW_HOURS ?? 24) || 24,
);

@Processor(QUEUE_ENRICH, {
  concurrency: ENRICH_WORKER_CONCURRENCY,
})
export class EnrichProcessor extends WorkerHost {
  private readonly logger = new Logger(EnrichProcessor.name);

  private isRecentlyEnriched(lead: Lead): boolean {
    if (ENRICH_REUSE_WINDOW_HOURS <= 0) return false;
    if (!lead.enrichedAt) return false;
    const ageMs = Date.now() - lead.enrichedAt.getTime();
    return ageMs >= 0 && ageMs < ENRICH_REUSE_WINDOW_HOURS * 60 * 60 * 1000;
  }

  private matchesTargetRegion(
    location: string | null,
    profile: ProductProfile | null,
  ): boolean {
    const regions = (profile?.targetRegions ?? [])
      .map((r) => r.trim().toLowerCase())
      .filter(Boolean);
    if (!regions.length) return true;
    const loc = (location ?? '').trim().toLowerCase();
    if (!loc) return false;

    return regions.some((region) => {
      if (loc.includes(region)) return true;
      if (region.includes('ontario')) {
        const europeanSignals =
          /(belgium|brussels|france|germany|italy|spain|netherlands|amsterdam|paris|berlin|madrid|rome|europe|eu\b|uk\b|united kingdom|england)/i;
        if (europeanSignals.test(loc)) return false;

        const ontarioSignals =
          /(\bontario\b|\bon,\s*canada\b|,\s*on\b|toronto|mississauga|brampton|hamilton|ottawa|london\s*,\s*on|kitchener|waterloo|windsor|markham|vaughan|richmond hill|oakville|burlington)/i;
        const canadaSignal = /\bcanada\b/i;

        if (ontarioSignals.test(loc)) return true;
        return (
          canadaSignal.test(loc) &&
          /(toronto|ottawa|hamilton|ontario)/i.test(loc)
        );
      }
      return false;
    });
  }

  constructor(
    @InjectRepository(Lead)
    private readonly leads: Repository<Lead>,
    @InjectRepository(ProductProfile)
    private readonly profiles: Repository<ProductProfile>,
    private readonly ai: AiService,
  ) {
    super();
  }

  async process(job: Job<EnrichLeadPayload, unknown, string>): Promise<void> {
    const ids = Array.from(
      new Set([
        ...(job.data.leadId ? [job.data.leadId] : []),
        ...(job.data.leadIds ?? []),
      ]),
    );
    if (!ids.length) {
      this.logger.warn(`Enrich job ${job.id} missing lead ids`);
      return;
    }

    const leads = await this.leads.find({ where: { id: In(ids) } });
    if (!leads.length) {
      this.logger.warn(`No leads found for enrichment job ${job.id}`);
      return;
    }

    const [profile] = await this.profiles.find({
      order: { updatedAt: 'DESC' },
      take: 1,
    });

    const leadsToEnrich = job.data.force
      ? leads
      : leads.filter((lead) => !this.isRecentlyEnriched(lead));
    if (!leadsToEnrich.length) {
      this.logger.log(
        `Skipped enrichment job ${job.id}: all ${leads.length} leads were enriched within ${ENRICH_REUSE_WINDOW_HOURS}h`,
      );
      return;
    }

    const enrichments = await this.ai.enrichLeadsBatch(
      leadsToEnrich.map((lead) => ({
        companyName: lead.companyName,
        descriptionSnippet: lead.summary ?? undefined,
        location: lead.location ?? undefined,
        industry: lead.industry ?? undefined,
        contactUrl: lead.contactUrl ?? undefined,
        emails: lead.emails ?? [],
      })),
      profile,
    );

    for (const [index, lead] of leadsToEnrich.entries()) {
      const result = enrichments[index];
      if (!result) continue;

      lead.industry = result.industry;
      lead.summary = result.summary;
      lead.score = result.score;
      lead.poorFitSignals = result.poorFitSignals;
      lead.enrichedAt = new Date();

      if (!this.matchesTargetRegion(lead.location, profile)) {
        await this.leads.remove(lead);
        this.logger.log(`Removed lead ${lead.id} outside target region`);
        continue;
      }

      await this.leads.save(lead);
      this.logger.log(`Enriched lead ${lead.id} score=${result.score}`);
    }
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, err: Error): void {
    this.logger.error(`Enrich job ${job?.id} failed: ${err.message}`);
  }
}
