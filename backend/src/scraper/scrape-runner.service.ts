import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { filterBusinessEmails } from '../common/email-blocklist';
import { LeadSourceType } from '../entities/enums';
import { ProductProfile } from '../entities/product-profile.entity';
import { ScrapeJob } from '../entities/scrape-job.entity';
import { LeadsService } from '../leads/leads.service';
import { CreateLeadDto } from '../leads/dto/create-lead.dto';
import { DirectoryAdapter } from './directory.adapter';
import { GoogleSearchAdapter } from './google-search.adapter';
import { ProspectFitVerifierService } from './prospect-fit-verifier.service';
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

  private isHardWholesaleRejection(reason: string): boolean {
    return [
      'blacklisted_finance_crypto_for_physical_wholesale',
      'outside_vertical_food_signal',
      'consumer_or_nonbusiness_signal',
      'brand_owner_not_reseller',
      'seller_only_no_channel_buying_signal',
      'missing_buyer_channel_signal',
    ].includes(reason);
  }

  private isPhysicalWholesaleTarget(profile: ProductProfile | null): boolean {
    if (!profile) return false;
    const text = [
      profile.productName,
      profile.productCategory ?? '',
      ...(profile.targetIndustries ?? []),
      ...(profile.fitKeywords ?? []),
    ]
      .join(' ')
      .toLowerCase();

    const physicalSignals =
      /(apparel|clothing|garment|fashion|textile|uniform|retail|wholesale|private\s*label|consumer\s*goods|merchandise|footwear|shoes)/i;
    const digitalSignals =
      /(software|saas|platform|api|cloud|it\s*services|consulting|automation|fintech|crypto|blockchain|web3)/i;

    return physicalSignals.test(text) && !digitalSignals.test(text);
  }

  private matchesTargetRegion(
    location: string | undefined,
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

        // If the location is text-heavy, require an explicit Canada hint to avoid EU drift.
        return (
          canadaSignal.test(loc) &&
          /(toronto|ottawa|hamilton|ontario)/i.test(loc)
        );
      }
      return false;
    });
  }

  private hasOntarioSearchSignal(payload: WebsiteLeadPayload): boolean {
    const text = [
      payload.searchQuery ?? '',
      payload.sourceUrl ?? '',
      payload.companyName ?? '',
    ]
      .join(' ')
      .toLowerCase();
    return /(ontario|toronto|ottawa|hamilton|mississauga|brampton|kitchener|waterloo|windsor|markham|vaughan|oakville|burlington|canada)/i.test(
      text,
    );
  }

  private hasMassMarketApparelSignal(
    payload: WebsiteLeadPayload,
    profile: ProductProfile | null,
  ): boolean {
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

    const productSignals =
      /(shirt|t-?shirt|apparel|clothing|garment|uniform|dress shirt|button\s*down)/i;
    const channelSignals =
      /(wholesale|distributor|supplier|private label|value apparel|discount|mass market|general merchandise|retail buyer)/i;
    return productSignals.test(text) && channelSignals.test(text);
  }

  private isIrrelevantDomain(payload: WebsiteLeadPayload): boolean {
    const text = [
      payload.domain ?? '',
      payload.sourceUrl ?? '',
      payload.companyName ?? '',
    ]
      .join(' ')
      .toLowerCase();
    return /(clinic|hospital|healthsystem|medical|pharma|software|saas|fintech|bank|insurance|dictionary|thesaurus|wikipedia|reddit|quora|restaurant|cafe|bakery|catering|foodservice|grocery|zmenu|menuwithprice|allmenus|menuism)/i.test(
      text,
    );
  }

  private looksLikeCompanyName(name: string): boolean {
    const trimmed = name.trim().replace(/\s+/g, ' ');
    if (!trimmed || trimmed.length < 2) return false;

    const generic = new Set([
      'home',
      'about',
      'contact',
      'products',
      'product',
      'services',
      'service',
      'directory',
      'listing',
      'search results',
      'result',
      'none',
      'unknown',
    ]);
    if (generic.has(trimmed.toLowerCase())) return false;

    if (
      /(^|\s)(best|top|near me|in ontario|in canada|suppliers?|buyers?|wholesalers?)($|\s)/i.test(
        trimmed,
      )
    ) {
      return false;
    }

    if (
      /\b(click here|learn more|read more|view details|open now)\b/i.test(
        trimmed,
      )
    ) {
      return false;
    }

    return true;
  }

  private hasContactSignal(
    payload: WebsiteLeadPayload,
    businessEmails: string[],
  ): boolean {
    return businessEmails.length > 0 || !!payload.contactUrl?.trim();
  }

  private isCompanyCandidate(payload: WebsiteLeadPayload): boolean {
    if (!this.looksLikeCompanyName(payload.companyName)) {
      return false;
    }
    if (this.isIrrelevantDomain(payload)) {
      return false;
    }

    const text = [
      payload.companyName,
      payload.initialSummary ?? '',
      payload.searchQuery ?? '',
    ]
      .join(' ')
      .toLowerCase();
    if (
      /(search result|results for|directory of|list of|find .* near me)/i.test(
        text,
      )
    ) {
      return false;
    }

    return true;
  }

  constructor(
    private readonly website: WebsiteAdapter,
    private readonly googleSearch: GoogleSearchAdapter,
    private readonly directory: DirectoryAdapter,
    private readonly leads: LeadsService,
    private readonly tier2Agent: Tier2AgentService,
    private readonly fitVerifier: ProspectFitVerifierService,
    private readonly config: ConfigService,
    @InjectRepository(ProductProfile)
    private readonly profiles: Repository<ProductProfile>,
  ) {}

  private isTier2Enabled(): boolean {
    return String(this.config.get('TIER2_ENABLED') ?? 'true') !== 'false';
  }

  async execute(job: ScrapeJob): Promise<ScrapeExecutionResult> {
    const [profile] = await this.profiles.find({
      order: { updatedAt: 'DESC' },
      take: 1,
    });
    this.fitVerifier.beginRun(job.id);

    switch (job.sourceType) {
      case LeadSourceType.WEBSITE:
        return this.runWebsite(job.id, job.query, profile);
      case LeadSourceType.GOOGLE_SEARCH:
        return this.runGoogleSearch(job.id, job.query, profile);
      case LeadSourceType.DIRECTORY:
        return this.runDirectory(job.id, job.query, profile);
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
    const directCandidates: WebsiteLeadPayload[] = [];

    for (const payload of payloads) {
      const businessEmails = filterBusinessEmails(payload.emails ?? []);
      if (businessEmails.length > 0) {
        directCandidates.push({ ...payload, emails: businessEmails });
        continue;
      }

      if (!tier2Enabled) {
        directCandidates.push(payload);
        tier2SkipCount++;
        continue;
      }

      const agentResult = await this.tier2Agent.run({
        scrapeJobId,
        companyUrl: payload.sourceUrl,
        seed: payload,
        sourceType: payload.sourceType,
        profile,
        persistLead: (nextPayload) =>
          this.persistLead(nextPayload, profile, scrapeJobId),
      });

      if (agentResult.persisted) {
        leadsFound++;
        tier2SuccessCount++;
        maxScore = Math.max(maxScore, agentResult.score);
      } else {
        directCandidates.push(payload);
        tier2SkipCount++;
      }
    }

    if (directCandidates.length > 0) {
      const tier1Results = await this.persistLeadsBatch(
        directCandidates,
        profile,
        scrapeJobId,
      );
      for (const result of tier1Results) {
        if (!result.persisted) continue;
        leadsFound++;
        tier1SuccessCount++;
        maxScore = Math.max(maxScore, result.score);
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

  private async persistLeadsBatch(
    payloads: WebsiteLeadPayload[],
    profile: ProductProfile | null,
    scrapeJobId: string,
  ): Promise<Array<{ persisted: boolean; score: number; leadId?: string }>> {
    if (!payloads.length) return [];

    const out: Array<{ persisted: boolean; score: number; leadId?: string }> =
      [];
    for (const payload of payloads) {
      out.push(await this.persistLead(payload, profile, scrapeJobId));
    }
    return out;
  }

  private async runGoogleSearch(
    scrapeJobId: string,
    query: string,
    profile: ProductProfile | null,
  ): Promise<ScrapeExecutionResult> {
    const payloads = await this.googleSearch.searchToLeads(query);
    const results = await this.persistLeadsBatch(
      payloads,
      profile,
      scrapeJobId,
    );

    let n = 0;
    let maxScore = 0;
    for (const result of results) {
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

  private async runDirectory(
    scrapeJobId: string,
    query: string,
    profile: ProductProfile | null,
  ): Promise<ScrapeExecutionResult> {
    const payloads = await this.directory.searchToLeads(query);
    if (!payloads.length) {
      return {
        leadsFound: 0,
        maxScore: 0,
        tier1SuccessCount: 0,
        tier2SuccessCount: 0,
        tier2SkipCount: 0,
      };
    }
    const results = await this.persistLeadsBatch(
      payloads,
      profile,
      scrapeJobId,
    );
    let leadsFound = 0;
    let maxScore = 0;
    for (const result of results) {
      if (!result.persisted) continue;
      leadsFound += 1;
      maxScore = Math.max(maxScore, result.score);
    }

    return {
      leadsFound,
      maxScore,
      tier1SuccessCount: 0,
      tier2SuccessCount: 0,
      tier2SkipCount: 0,
    };
  }

  private async persistLead(
    p: WebsiteLeadPayload,
    profile: ProductProfile | null,
    scrapeJobId: string,
  ): Promise<{ persisted: boolean; score: number; leadId?: string }> {
    const businessEmails = filterBusinessEmails(p.emails ?? []);

    if (!this.isCompanyCandidate(p)) {
      this.logger.debug(
        `Lead rejected by company identity gate: ${p.companyName} (${p.sourceUrl})`,
      );
      return { persisted: false, score: 0 };
    }

    if (!this.hasContactSignal(p, businessEmails)) {
      this.logger.debug(
        `Lead rejected due to missing contact signals: ${p.companyName} (${p.sourceUrl})`,
      );
      return { persisted: false, score: 0 };
    }

    if (
      !this.matchesTargetRegion(p.location, profile) &&
      !this.hasOntarioSearchSignal(p)
    ) {
      this.logger.debug(
        `Lead rejected by region gate: ${p.companyName} (${p.sourceUrl}) location=${p.location ?? 'unknown'} search=${p.searchQuery ?? 'none'}`,
      );
      return { persisted: false, score: 0 };
    }

    const fit = this.evaluateWholesaleFit(p, profile);
    if (!fit.accepted && this.isHardWholesaleRejection(fit.reason)) {
      this.logger.debug(
        `Lead rejected by wholesale fit gate (${fit.reason}): ${p.companyName} (${p.sourceUrl})`,
      );
      return { persisted: false, score: 0 };
    }
    if (!fit.accepted) {
      this.logger.debug(
        `Lead kept for scoring despite weak wholesale-fit (${fit.reason}): ${p.companyName} (${p.sourceUrl})`,
      );
    }

    const fitVerification = await this.fitVerifier.verify({
      scrapeJobId,
      payload: p,
      profile,
      heuristicAccepted: fit.accepted,
      heuristicReason: fit.reason,
    });

    if (!fitVerification.accepted) {
      this.logger.debug(
        `Lead rejected by fit verifier (${fitVerification.reason}): ${p.companyName} (${p.sourceUrl}) score=${fitVerification.score}`,
      );
      return { persisted: false, score: fitVerification.score };
    }

    const dto: CreateLeadDto = {
      companyName: p.companyName,
      productName: profile?.productName ?? undefined,
      domain: p.domain ?? undefined,
      industry: fitVerification.industry ?? p.industry,
      location: p.location,
      sourceUrl: p.sourceUrl,
      sourceType: p.sourceType,
      emails: businessEmails,
      consentBasisUrl: p.consentBasisUrl,
      contactUrl: p.contactUrl,
      initialSummary: p.initialSummary || undefined,
      summary: fitVerification.summary || p.initialSummary || undefined,
      score: fitVerification.score,
      poorFitSignals: fitVerification.poorFitSignals,
    };

    const saved = await this.leads.create(dto);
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
      payload.contactUrl ?? '',
      ...(payload.emails ?? []),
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
      /\bprocurement\b/,
      /\bpurchasing\b/,
      /\bb2b\b/,
      /\btrade\b/,
      /\bdealer(s)?\b/,
    ];
    const buyerChannelSignals = [
      /\bwholesale account\b/,
      /\bbecome (a )?(dealer|retailer|stockist|reseller|partner)\b/,
      /\bretail(er)? partners?\b/,
      /\bdistributor(s)?\b/,
      /\breseller(s)?\b/,
      /\bprocurement\b/,
      /\bpurchasing\b/,
      /\bvendor (application|registration)\b/,
      /\bchannel partners?\b/,
      /\bfor retailers\b/,
      /\bfor distributors\b/,
      /\bfor dealers\b/,
      /\bprivate label\b/,
    ];
    const disqualifiers = [
      /\bpersonal blog\b/,
      /\bportfolio\b/,
      /\bconsumer only\b/,
      /\bdirect to consumer\b/,
      /\bd2c\b/,
      /\bhobby\b/,
    ];

    const foodSignals =
      /(restaurant|cafe|coffee|bakery|foodservice|food\s+delivery|catering|grocery|supermarket|meal\s+prep)/i;
    const financeCryptoSignals =
      /(crypto|blockchain|web3|nft|token|defi|wallet|exchange|trading\s*platform|brokerage|hedge\s*fund|venture\s*capital|fintech|bank|banking|insurance|asset\s*management|investment\s*firm|payment\s*gateway|payments\s*processor)/i;
    const brandOwnerSignals =
      /(official\s+site|our\s+collections?|our\s+brand|shop\s+now|direct\s+to\s+consumer|d2c|founded\s+in|brand\s+story)/i;
    const storefrontSignals =
      /(add\s+to\s+cart|checkout|new arrivals|lookbook|size chart|shop now|buy now|wishlist|free shipping|returns? policy)/i;

    const hasWholesaleSignal = wholesaleSignals.some((rx) =>
      rx.test(observableText),
    );
    const hasBuyerChannelSignal = buyerChannelSignals.some((rx) =>
      rx.test(combinedText),
    );
    const hasDisqualifier = disqualifiers.some((rx) => rx.test(observableText));
    const hasFoodSignal = foodSignals.test(observableText);
    const hasFinanceCryptoSignal = financeCryptoSignals.test(observableText);
    const hasB2BSignal =
      /(\bb2b\b|\benterprise\b|\bbusiness\b|\bcompany\b|\borganizations?\b|\bsaas\b|\bsoftware\b)/i.test(
        observableText,
      );

    const profileKeywords = (profile?.fitKeywords ?? [])
      .map((k) => k.trim().toLowerCase())
      .filter((k) => k.length >= 3);
    const profileIndustries = (profile?.targetIndustries ?? [])
      .map((i) => i.trim().toLowerCase())
      .filter((i) => i.length >= 3);

    const hasKeywordFit = profileKeywords.some((k) => combinedText.includes(k));
    const hasIndustryFit = profileIndustries.some((i) =>
      combinedText.includes(i),
    );

    const looksLikeBrandOwner = brandOwnerSignals.test(observableText);
    const looksLikeStorefront = storefrontSignals.test(observableText);
    const hasRoleBasedSalesEmail = (payload.emails ?? []).some((email) =>
      /^(sales|wholesale|distribution|dealer|procurement|purchasing|commercial|partner|bizdev|business|orders?)@/i.test(
        email,
      ),
    );
    const hasResellerChannelSignal =
      /(distributor|reseller|wholesale|procurement|purchasing|private\s*label|dealer|stockist|retail\s+partners?)/i.test(
        observableText,
      );
    const buyerIntentMet =
      hasBuyerChannelSignal ||
      hasRoleBasedSalesEmail ||
      hasResellerChannelSignal;

    if (hasDisqualifier) {
      return { accepted: false, reason: 'consumer_or_nonbusiness_signal' };
    }

    if (hasFoodSignal) {
      return { accepted: false, reason: 'outside_vertical_food_signal' };
    }

    if (this.isPhysicalWholesaleTarget(profile) && hasFinanceCryptoSignal) {
      return {
        accepted: false,
        reason: 'blacklisted_finance_crypto_for_physical_wholesale',
      };
    }

    if (looksLikeBrandOwner && !buyerIntentMet) {
      return { accepted: false, reason: 'brand_owner_not_reseller' };
    }

    if (looksLikeStorefront && !buyerIntentMet) {
      return {
        accepted: false,
        reason: 'seller_only_no_channel_buying_signal',
      };
    }

    if (!buyerIntentMet) {
      return { accepted: false, reason: 'missing_buyer_channel_signal' };
    }

    if (
      !hasWholesaleSignal &&
      !(hasB2BSignal && (hasKeywordFit || hasIndustryFit))
    ) {
      return { accepted: false, reason: 'missing_wholesale_or_b2b_fit_signal' };
    }

    if (profile && !(hasKeywordFit || hasIndustryFit)) {
      return { accepted: false, reason: 'outside_product_profile_target' };
    }

    return { accepted: true, reason: 'qualified_wholesale_buyer' };
  }
}
