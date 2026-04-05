import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Lead } from '../../entities/lead.entity';
import { ProductProfile } from '../../entities/product-profile.entity';
import { QUEUE_ENRICH, EnrichLeadPayload } from '../queue.constants';
import { QwenService } from '../../qwen/qwen.service';

@Processor(QUEUE_ENRICH, {
  concurrency: 3,
})
export class EnrichProcessor extends WorkerHost {
  private readonly logger = new Logger(EnrichProcessor.name);

  private matchesTargetRegion(location: string | null, profile: ProductProfile | null): boolean {
    const regions = (profile?.targetRegions ?? []).map((r) => r.trim().toLowerCase()).filter(Boolean);
    if (!regions.length) return true;
    const loc = (location ?? '').trim().toLowerCase();
    if (!loc) return false;

    return regions.some((region) => {
      if (loc.includes(region)) return true;
      if (region.includes('ontario')) {
        const europeanSignals = /(belgium|brussels|france|germany|italy|spain|netherlands|amsterdam|paris|berlin|madrid|rome|europe|eu\b|uk\b|united kingdom|england)/i;
        if (europeanSignals.test(loc)) return false;

        const ontarioSignals =
          /(\bontario\b|\bon,\s*canada\b|,\s*on\b|toronto|mississauga|brampton|hamilton|ottawa|london\s*,\s*on|kitchener|waterloo|windsor|markham|vaughan|richmond hill|oakville|burlington)/i;
        const canadaSignal = /\bcanada\b/i;

        if (ontarioSignals.test(loc)) return true;
        return canadaSignal.test(loc) && /(toronto|ottawa|hamilton|ontario)/i.test(loc);
      }
      return false;
    });
  }

  constructor(
    @InjectRepository(Lead)
    private readonly leads: Repository<Lead>,
    @InjectRepository(ProductProfile)
    private readonly profiles: Repository<ProductProfile>,
    private readonly qwen: QwenService,
  ) {
    super();
  }

  async process(job: Job<EnrichLeadPayload, unknown, string>): Promise<void> {
    const { leadId } = job.data;
    const lead = await this.leads.findOne({ where: { id: leadId } });
    if (!lead) {
      this.logger.warn(`Lead ${leadId} not found for enrichment`);
      return;
    }

    const [profile] = await this.profiles.find({
      order: { updatedAt: 'DESC' },
      take: 1,
    });

    const result = await this.qwen.enrichLead(
      {
        companyName: lead.companyName,
        descriptionSnippet: lead.summary ?? undefined,
        location: lead.location ?? undefined,
      },
      profile,
    );

    lead.industry = result.industry;
    lead.summary = result.summary;
    lead.score = result.score;
    lead.poorFitSignals = result.poorFitSignals;
    lead.enrichedAt = new Date();

    if (!this.matchesTargetRegion(lead.location, profile)) {
      await this.leads.remove(lead);
      this.logger.log(`Removed lead ${leadId} outside target region`);
      return;
    }

    if (result.score < 40) {
      await this.leads.remove(lead);
      this.logger.log(`Removed lead ${leadId} after enrichment score=${result.score}`);
      return;
    }

    await this.leads.save(lead);
    this.logger.log(`Enriched lead ${leadId} score=${result.score}`);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, err: Error): void {
    this.logger.error(`Enrich job ${job?.id} failed: ${err.message}`);
  }
}
