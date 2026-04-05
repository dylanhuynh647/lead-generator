import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { filterBusinessEmails } from '../common/email-blocklist';
import { LeadSourceType } from '../entities/enums';
import { QwenService } from '../qwen/qwen.service';
import { ProductProfile } from '../entities/product-profile.entity';
import { ScrapeJob } from '../entities/scrape-job.entity';
import { LeadsService } from '../leads/leads.service';
import { CreateLeadDto } from '../leads/dto/create-lead.dto';
import { DirectoryAdapter } from './directory.adapter';
import { MapsAdapter } from './maps.adapter';
import { Tier2AgentService } from './tier2-agent.service';
import type { WebsiteLeadPayload } from './website.adapter';
import { WebsiteAdapter } from './website.adapter';

export type ScrapeExecutionResult = {
  leadsFound: number;
  maxScore: number;
  tier1SuccessCount: number;
  tier2SuccessCount: number;
  tier2SkipCount: number;
};

@Injectable()
export class ScrapeRunnerService {
  private readonly logger = new Logger(ScrapeRunnerService.name);

  private matchesTargetRegion(location: string | undefined, profile: ProductProfile | null): boolean {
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

        // If the location is text-heavy, require an explicit Canada hint to avoid EU drift.
        return canadaSignal.test(loc) && /(toronto|ottawa|hamilton|ontario)/i.test(loc);
      }
      return false;
    });
  }

  private hasOntarioSearchSignal(payload: WebsiteLeadPayload): boolean {
    const text = [payload.searchQuery ?? '', payload.sourceUrl ?? '', payload.companyName ?? '']
      .join(' ')
      .toLowerCase();
    return /(ontario|toronto|ottawa|hamilton|mississauga|brampton|kitchener|waterloo|windsor|markham|vaughan|oakville|burlington|canada)/i.test(
      text,
    );
  }

  private hasMassMarketApparelSignal(payload: WebsiteLeadPayload, profile: ProductProfile | null): boolean {
    const text = [
      payload.searchQuery ?? '',
      payload.initialSummary ?? '',
      payload.companyName ?? '',
      payload.domain ?? '',
      profile?.productName ?? '',
      ...(profile?.targetIndustries ?? []),
      ...(profile?.fitKeywords ?? []),
    ]
      .join(' ')
      .toLowerCase();

    const productSignals = /(shirt|t-?shirt|apparel|clothing|garment|uniform|dress shirt|button\s*down)/i;
    const channelSignals = /(wholesale|distributor|supplier|private label|value apparel|discount|mass market|general merchandise|retail buyer)/i;
    return productSignals.test(text) && channelSignals.test(text);
  }

  private isIrrelevantDomain(payload: WebsiteLeadPayload): boolean {
    const text = [payload.domain ?? '', payload.sourceUrl ?? '', payload.companyName ?? '']
      .join(' ')
      .toLowerCase();
    return /(clinic|hospital|healthsystem|medical|pharma|software|saas|fintech|bank|insurance|dictionary|thesaurus|wikipedia|reddit|quora|restaurant|cafe|bakery|catering|foodservice|grocery|zmenu|menuwithprice|allmenus|menuism)/i.test(
      text,
    );
  }

  constructor(
    private readonly website: WebsiteAdapter,
    private readonly maps: MapsAdapter,
    private readonly directory: DirectoryAdapter,
    private readonly leads: LeadsService,
    private readonly qwen: QwenService,
    private readonly tier2Agent: Tier2AgentService,
    private readonly config: ConfigService,
    @InjectRepository(ProductProfile)
    private readonly profiles: Repository<ProductProfile>,
  ) {}

  private isTier2Enabled(): boolean {
    return String(this.config.get('TIER2_ENABLED') ?? 'true') !== 'false';
  }

  async execute(job: ScrapeJob): Promise<ScrapeExecutionResult> {
    const [profile] = await this.profiles.find({ order: { updatedAt: 'DESC' }, take: 1 });

    switch (job.sourceType) {
      case LeadSourceType.WEBSITE:
        return this.runWebsite(job.id, job.query, profile);
      case LeadSourceType.GOOGLE_MAPS:
        return this.runMaps(job.query, profile);
      case LeadSourceType.DIRECTORY:
        return this.runDirectory(job.query, profile);
      default:
        this.logger.warn(`Unknown source type: ${job.sourceType}`);
        return {
          leadsFound: 0,
          maxScore: 0,
          tier1SuccessCount: 0,
          tier2SuccessCount: 0,
          tier2SkipCount: 0,
        };
    }
  }

  private async runWebsite(
    scrapeJobId: string,
    query: string,
    profile: ProductProfile | null,
  ): Promise<ScrapeExecutionResult> {
    const payloads = await this.website.searchAndCrawl(query);
    const tier2Enabled = this.isTier2Enabled();

    let leadsFound = 0;
    let maxScore = 0;
    let tier1SuccessCount = 0;
    let tier2SuccessCount = 0;
    let tier2SkipCount = 0;

    for (const payload of payloads) {
      const businessEmails = filterBusinessEmails(payload.emails ?? []);
      if (businessEmails.length > 0) {
        const result = await this.persistLead({ ...payload, emails: businessEmails }, profile);
        if (result.persisted) {
          leadsFound++;
          tier1SuccessCount++;
          maxScore = Math.max(maxScore, result.score);
        }
        continue;
      }

      if (!tier2Enabled) {
        tier2SkipCount++;
        continue;
      }

      const agentResult = await this.tier2Agent.run({
        scrapeJobId,
        companyUrl: payload.sourceUrl,
        seed: payload,
        sourceType: payload.sourceType,
        profile,
        persistLead: (nextPayload) => this.persistLead(nextPayload, profile),
      });

      if (agentResult.persisted) {
        leadsFound++;
        tier2SuccessCount++;
        maxScore = Math.max(maxScore, agentResult.score);
      } else {
        tier2SkipCount++;
      }
    }

    return {
      leadsFound,
      maxScore,
      tier1SuccessCount,
      tier2SuccessCount,
      tier2SkipCount,
    };
  }

  private async runMaps(query: string, profile: ProductProfile | null): Promise<ScrapeExecutionResult> {
    const payloads = await this.maps.searchToLeads(query);
    let n = 0;
    let maxScore = 0;
    for (const p of payloads) {
      const result = await this.persistLead(p, profile);
      if (result.persisted) {
        n++;
        maxScore = Math.max(maxScore, result.score);
      }
    }
    return {
      leadsFound: n,
      maxScore,
      tier1SuccessCount: 0,
      tier2SuccessCount: 0,
      tier2SkipCount: 0,
    };
  }

  private async runDirectory(query: string, profile: ProductProfile | null): Promise<ScrapeExecutionResult> {
    const payload = await this.directory.profileToLead(query);
    if (!payload) {
      return {
        leadsFound: 0,
        maxScore: 0,
        tier1SuccessCount: 0,
        tier2SuccessCount: 0,
        tier2SkipCount: 0,
      };
    }
    const result = await this.persistLead(payload, profile);
    return result.persisted
      ? {
          leadsFound: 1,
          maxScore: result.score,
          tier1SuccessCount: 0,
          tier2SuccessCount: 0,
          tier2SkipCount: 0,
        }
      : {
          leadsFound: 0,
          maxScore: 0,
          tier1SuccessCount: 0,
          tier2SuccessCount: 0,
          tier2SkipCount: 0,
        };
  }

  private async persistLead(
    p: WebsiteLeadPayload,
    profile: ProductProfile | null,
  ): Promise<{ persisted: boolean; score: number; leadId?: string }> {
    const businessEmails = filterBusinessEmails(p.emails ?? []);
    if (!businessEmails.length) {
      return { persisted: false, score: 0 };
    }

    const enrichment = await this.qwen.enrichLead(
      {
        companyName: p.companyName,
        descriptionSnippet: [p.initialSummary ?? '', p.searchQuery ? `Search intent: ${p.searchQuery}` : '']
          .filter(Boolean)
          .join(' | '),
        location: p.location,
      },
      profile,
    );

    const fit = this.evaluateWholesaleFit(p, profile);
    if (!fit.accepted) {
      this.logger.debug(
        `Lead kept with low fit (${fit.reason}, score=${enrichment.score}): ${p.companyName} (${p.sourceUrl})`,
      );
    }

    const dto: CreateLeadDto = {
      companyName: p.companyName,
      productName: profile?.productName ?? undefined,
      domain: p.domain ?? undefined,
      industry: p.industry,
      location: p.location,
      sourceUrl: p.sourceUrl,
      sourceType: p.sourceType,
      emails: businessEmails,
      consentBasisUrl: p.consentBasisUrl,
      contactUrl: p.contactUrl,
      initialSummary: p.initialSummary || undefined,
      summary: enrichment.summary,
      score: enrichment.score,
      poorFitSignals: enrichment.poorFitSignals,
    };
    if (!this.matchesTargetRegion(dto.location, profile) && !this.hasOntarioSearchSignal(p)) {
      this.logger.debug(
        `Lead rejected by region gate: ${p.companyName} (${p.sourceUrl}) location=${dto.location ?? 'unknown'} search=${p.searchQuery ?? 'none'}`,
      );
      return { persisted: false, score: dto.score ?? 0 };
    }

    // When sites block deep crawling (403/anti-bot), keep strong Ontario + B2B apparel-channel candidates.
    if (
      (dto.score ?? 0) < 40 &&
      this.hasOntarioSearchSignal(p) &&
      this.hasMassMarketApparelSignal(p, profile) &&
      !this.isIrrelevantDomain(p)
    ) {
      dto.score = 40;
    }

    if ((dto.score ?? 0) < 40) {
      this.logger.debug(
        `Lead rejected by score floor: ${p.companyName} (${p.sourceUrl}) score=${dto.score ?? 0} search=${p.searchQuery ?? 'none'}`,
      );
      return { persisted: false, score: dto.score ?? 0 };
    }
    const saved = await this.leads.create(dto, { skipEnrichmentQueue: true });
    return { persisted: true, score: dto.score ?? 0, leadId: saved.id };
  }

  private evaluateWholesaleFit(
    payload: WebsiteLeadPayload,
    profile: ProductProfile | null,
  ): { accepted: boolean; reason: string } {
    const observableText = [
      payload.companyName,
      payload.industry ?? '',
      payload.initialSummary ?? '',
      payload.sourceUrl,
      payload.location ?? '',
    ]
      .join(' ')
      .toLowerCase();

    const queryText = (payload.searchQuery ?? '').toLowerCase();
    const combinedText = `${observableText} ${queryText}`;

    const wholesaleSignals = [
      /\bwholesale\b/,
      /\bbulk\b/,
      /\bdistributor(s)?\b/,
      /\breseller(s)?\b/,
      /\bsupplier(s)?\b/,
      /\bprocurement\b/,
      /\bpurchasing\b/,
      /\bb2b\b/,
      /\btrade\b/,
      /\bdealer(s)?\b/,
    ];
    const disqualifiers = [
      /\bpersonal blog\b/,
      /\bportfolio\b/,
      /\bconsumer only\b/,
      /\bdirect to consumer\b/,
      /\bd2c\b/,
      /\bhobby\b/,
    ];

    const foodSignals = /(restaurant|cafe|coffee|bakery|foodservice|food\s+delivery|catering|grocery|supermarket|meal\s+prep)/i;
    const brandOwnerSignals = /(official\s+site|our\s+collections?|our\s+brand|shop\s+now|direct\s+to\s+consumer|d2c|founded\s+in|brand\s+story)/i;

    const hasWholesaleSignal = wholesaleSignals.some((rx) => rx.test(observableText));
    const hasDisqualifier = disqualifiers.some((rx) => rx.test(observableText));
    const hasFoodSignal = foodSignals.test(observableText);
    const hasB2BSignal = /(\bb2b\b|\benterprise\b|\bbusiness\b|\bcompany\b|\borganizations?\b|\bsaas\b|\bsoftware\b)/i.test(
      observableText,
    );

    const profileKeywords = (profile?.fitKeywords ?? [])
      .map((k) => k.trim().toLowerCase())
      .filter((k) => k.length >= 3);
    const profileIndustries = (profile?.targetIndustries ?? [])
      .map((i) => i.trim().toLowerCase())
      .filter((i) => i.length >= 3);

    const hasKeywordFit = profileKeywords.some((k) => combinedText.includes(k));
    const hasIndustryFit = profileIndustries.some((i) => combinedText.includes(i));

    const looksLikeBrandOwner = brandOwnerSignals.test(observableText);
    const hasResellerChannelSignal = /(distributor|reseller|wholesale|supplier|procurement|purchasing|private\s*label)/i.test(
      observableText,
    );

    if (hasDisqualifier) {
      return { accepted: false, reason: 'consumer_or_nonbusiness_signal' };
    }

    if (hasFoodSignal) {
      return { accepted: false, reason: 'outside_vertical_food_signal' };
    }

    if (looksLikeBrandOwner && !hasResellerChannelSignal) {
      return { accepted: false, reason: 'brand_owner_not_reseller' };
    }

    if (!hasWholesaleSignal && !(hasB2BSignal && (hasKeywordFit || hasIndustryFit))) {
      return { accepted: false, reason: 'missing_wholesale_or_b2b_fit_signal' };
    }

    if (profile && !(hasKeywordFit || hasIndustryFit)) {
      return { accepted: false, reason: 'outside_product_profile_target' };
    }

    return { accepted: true, reason: 'qualified_wholesale_buyer' };
  }
}
