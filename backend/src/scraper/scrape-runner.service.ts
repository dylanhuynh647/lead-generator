import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  filterBusinessEmails,
  filterCompanyBusinessEmails,
} from '../common/email-blocklist';
import {
  hostnameFromUrlOrDomain,
  isBlockedContentDomain,
} from '../common/content-domain-blocklist';
import {
  ProductFamily,
  PRODUCT_FAMILY_TUNING,
  productFamilyFromProfile,
} from '../common/product-family-targeting';
import { matchesTargetRegion } from '../common/target-region';
import { LeadSourceType } from '../entities/enums';
import { ProductProfile } from '../entities/product-profile.entity';
import { QuerySet } from '../entities/query-set.entity';
import { ScrapeJob } from '../entities/scrape-job.entity';
import { LeadsService } from '../leads/leads.service';
import { CreateLeadDto } from '../leads/dto/create-lead.dto';
import { DirectoryAdapter } from './directory.adapter';
import { GoogleSearchAdapter } from './google-search.adapter';
import { ProspectFitVerifierService } from './prospect-fit-verifier.service';
import { Tier2AgentService } from './tier2-agent.service';
import type { WebsiteLeadPayload } from './website.adapter';
import { WebsiteAdapter } from './website.adapter';
import { clampInt, mapConcurrent } from './rate-limiter.util';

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
      'government_site',
      'non_commercial_association_site',
      'informational_family_group_site',
      'blocked_content_domain',
      'brand_owner_not_reseller',
      'seller_only_no_channel_buying_signal',
    ].includes(reason) || /^outside_[a-z_]+_category_service_vertical$/.test(reason);
  }

  private isGovernmentDomain(value: string | null | undefined): boolean {
    const host = hostnameFromUrlOrDomain(value);
    if (!host) return false;
    return (
      /\.gov(\.|$)/i.test(host) ||
      host === 'gc.ca' ||
      host.endsWith('.gc.ca') ||
      host === 'canada.ca' ||
      host.endsWith('.canada.ca') ||
      host === 'ontario.ca' ||
      host.endsWith('.ontario.ca') ||
      host === 'toronto.ca' ||
      host.endsWith('.toronto.ca')
    );
  }

  private nonCommercialSiteReason(
    payload: WebsiteLeadPayload,
    profile: ProductProfile | null,
  ): string | null {
    if (
      isBlockedContentDomain(payload.domain) ||
      isBlockedContentDomain(payload.sourceUrl) ||
      isBlockedContentDomain(payload.contactUrl)
    ) {
      return 'blocked_content_domain';
    }

    if (
      this.isGovernmentDomain(payload.domain) ||
      this.isGovernmentDomain(payload.sourceUrl) ||
      this.isGovernmentDomain(payload.contactUrl)
    ) {
      return 'government_site';
    }

    const companyText = [
      payload.companyName,
      payload.industry ?? '',
      payload.domain ?? '',
      payload.sourceUrl,
      payload.contactUrl ?? '',
      payload.initialSummary ?? '',
    ]
      .join(' ')
      .toLowerCase();
    const tuning = PRODUCT_FAMILY_TUNING[productFamilyFromProfile(profile)];
    const hasFamilySignal = tuning?.required.test(companyText) ?? false;
    const hasBuyerChannelSignal =
      /\b(wholesale|distributor|reseller|dealer|stockist|supplier|procurement|purchasing|private\s*label|vendor|retail partners?|category buyers?)\b/i.test(
        companyText,
      );

    if (
      this.isRetailBuyerFamily(profile) &&
      /\b(news|magazine|media|publisher|publishing|editorial|journalism|blog|reviews?|comparison|buyers guide|buying guide|app store|application marketplace|mobile app|software|saas|platform|developer tools?|tech news|technology news)\b/i.test(
        companyText,
      ) &&
      !hasBuyerChannelSignal
    ) {
      return 'news_or_software_site';
    }

    if (
      /\b(association|federation|foundation|council|chamber of commerce|nonprofit|non-profit|not-for-profit|charity|society|institute|board|alliance|coalition|trade group|advocacy group)\b/i.test(
        companyText,
      ) &&
      !(hasFamilySignal && hasBuyerChannelSignal)
    ) {
      return 'non_commercial_association_site';
    }

    if (
      /\b(resource center|information portal|consumer guide|buyers guide|what is|how to|learn about|family of products|product family|industry group|member directory)\b/i.test(
        companyText,
      ) &&
      !hasBuyerChannelSignal
    ) {
      return 'informational_family_group_site';
    }

    if (
      /\b(travel guide|tour operator|tourism|attractions?|things to do|country guide|world atlas|facts and details|exam prep|civil services?|ias exam|current affairs|study material|encyclopedia|reference article|educational article)\b/i.test(
        companyText,
      ) &&
      !hasBuyerChannelSignal
    ) {
      return 'informational_family_group_site';
    }

    if (
      /\b(autism|therapy|clinic|surgical|medical equipment|hospital supply|patient care|health resource|community resource|event calendar|local events?|tickets?|entertainment listings?|hoopla)\b/i.test(
        companyText,
      ) &&
      !hasBuyerChannelSignal
    ) {
      return 'outside_product_profile_target';
    }

    return null;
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

  private isRetailBuyerFamily(profile: ProductProfile | null): boolean {
    const family = productFamilyFromProfile(profile);
    return [
      'casual_clothing',
      'professional_clothing',
      'footwear',
      'electronics',
      'gaming',
      'sports',
      'home_kitchen',
      'bedding',
      'office',
      'small_appliances',
      'healthcare',
      'beauty',
      'automotive',
      'food_beverage',
      'toys',
      'furniture',
      'pets',
      'farming',
      'industrial',
    ].includes(family);
  }

  private productCategoryMismatchReason(
    payload: WebsiteLeadPayload,
    profile: ProductProfile | null,
  ): string | null {
    const family = productFamilyFromProfile(profile);
    const tuning = PRODUCT_FAMILY_TUNING[family];
    if (!tuning || family === 'general') return null;

    const companyEvidence = [
      payload.companyName,
      payload.industry ?? '',
      payload.domain ?? '',
      payload.sourceUrl,
      payload.contactUrl ?? '',
      ...(payload.emails ?? []),
    ]
      .join(' ')
      .toLowerCase();
    const candidateText = [
      companyEvidence,
      payload.initialSummary ?? '',
    ]
      .join(' ')
      .toLowerCase();

    const familySignal = tuning.required.test(candidateText);
    const directCompanyFamilySignal = tuning.required.test(companyEvidence);
    const offCategoryCompanySignal = tuning.offCategory.test(companyEvidence);

    if (offCategoryCompanySignal && !directCompanyFamilySignal) {
      return `outside_${family}_category_service_vertical`;
    }

    if (!familySignal) {
      return `missing_${family}_category_signal`;
    }

    return null;
  }

  private hasDirectProductFamilySignal(
    payload: WebsiteLeadPayload,
    profile: ProductProfile | null,
  ): boolean {
    const family = productFamilyFromProfile(profile);
    const tuning = PRODUCT_FAMILY_TUNING[family];
    if (!tuning || family === 'general') return false;

    const companyEvidence = [
      payload.companyName,
      payload.industry ?? '',
      payload.domain ?? '',
      payload.sourceUrl,
      payload.contactUrl ?? '',
      payload.initialSummary ?? '',
      ...(payload.emails ?? []),
    ]
      .join(' ')
      .toLowerCase();

    return tuning.required.test(companyEvidence);
  }

  private hasSpecificProductCategorySignal(
    payload: WebsiteLeadPayload,
    profile: ProductProfile | null,
  ): boolean {
    const family = productFamilyFromProfile(profile);
    const specificSignals: Partial<Record<ProductFamily, RegExp>> = {
      cleaning: /clean|janitorial|sanit|disinfect|trash|wipes?|mop|broom/i,
      laundry: /laundry|laundromat|linen|detergent|fabric|stain remover/i,
      electronics: /electronics?|charger|cable|adapter|audio|speaker|device|battery|power bank|tablet|phone accessory|camera|smartwatch|led/i,
      gaming: /gaming|video game|console|controller|esports|arcade|gamepad/i,
      casual_clothing: /apparel|clothing|garment|fashion|shirt|shirts|t-?shirt|tee|hoodie|streetwear|textile|boutique/i,
      professional_clothing: /apparel|clothing|garment|shirt|shirts|dress shirts?|button[-\s]?down|formalwear|businesswear|professionalwear|textile|menswear|womenswear/i,
      footwear: /footwear|shoe|shoes|boot|sneaker|sandal|safety footwear/i,
      sports: /sports?|sporting goods|fitness|gym|athletic|outdoor|team|club|training|exercise|yoga|soccer|basketball|baseball|hockey|golf/i,
      home_kitchen: /home|kitchen|cookware|dinnerware|housewares|utensil|cutlery|drinkware/i,
      bedding: /bedding|bed|sheet|pillow|linen|mattress|duvet|comforter/i,
      office: /office|stationery|desk|paper|folder|filing|notebook|planner/i,
      small_appliances: /appliance|blender|toaster|coffee maker|microwave|kettle|air fryer/i,
      healthcare: /healthcare|clinic|medical|patient|hospital|wellness|first aid|diagnostic/i,
      beauty: /beauty|cosmetic|skincare|salon|spa|nail|hair care/i,
      automotive: /automotive|mechanic|garage|fleet|vehicle|detailing|auto parts?/i,
      food_beverage: /food|beverage|restaurant|catering|grocery|cafe|bakery|snack|coffee|tea/i,
      toys: /toy|toys|kids|children|puzzle|educational toy|doll|plush/i,
      furniture: /furniture|chair|table|desk|sofa|cabinet|shelving/i,
      pets: /pet|dog|cat|grooming|animal|veterinary|aquarium/i,
      farming: /farm|agricultur|livestock|greenhouse|garden|seed|fertilizer|crop|ranch|feed|mineral/i,
      industrial: /tool|hardware|industrial|mro|contractor|construction|mechanic|equipment/i,
      software: /software|saas|platform|managed service|systems integrator|implementation|technology/i,
      services: /service|agency|consulting|outsourcing|operations/i,
    };
    const signal = specificSignals[family];
    if (!signal) return false;

    const companyEvidence = [
      payload.companyName,
      payload.industry ?? '',
      payload.domain ?? '',
      payload.sourceUrl,
      payload.contactUrl ?? '',
      payload.initialSummary ?? '',
      ...(payload.emails ?? []),
    ]
      .join(' ')
      .toLowerCase();

    return signal.test(companyEvidence);
  }

  private hasBuyerChannelEvidence(payload: WebsiteLeadPayload): boolean {
    const text = [
      payload.companyName,
      payload.industry ?? '',
      payload.domain ?? '',
      payload.contactUrl ?? '',
      payload.initialSummary ?? '',
      ...(payload.emails ?? []),
    ]
      .join(' ')
      .toLowerCase();

    return /\b(wholesale|distributor|distribution|reseller|dealer|stockist|supplier|procurement|purchasing|private\s*label|vendor|category buyers?|retail partners?|for retailers|for distributors|for dealers|bulk|b2b|trade|commercial accounts?)\b/i.test(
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
    if (this.nonCommercialSiteReason(payload, null)) {
      return true;
    }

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

  private isDirectoryListingCompany(payload: WebsiteLeadPayload): boolean {
    const text = [
      payload.domain ?? '',
      payload.sourceUrl ?? '',
      payload.companyName ?? '',
      payload.initialSummary ?? '',
    ]
      .join(' ')
      .toLowerCase();
    return /(apollo\.local|apollo\.io|linkedin\.com|facebook\.com|instagram\.com|yelp\.|yellowpages\.|411\.ca|bbb\.org|zoominfo\.com|crunchbase\.com|dnb\.com|opencorporates\.com|directory|listing page|list of companies|company directory|business directory)/i.test(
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

  private displayCompanyNameFromUrl(
    value: string | null | undefined,
  ): string | null {
    const host = hostnameFromUrlOrDomain(value);
    if (!host) return null;
    const labels = host.replace(/^www\./i, '').split('.').filter(Boolean);
    if (!labels.length) return null;
    const genericSecondLevel = new Set(['co', 'com', 'net', 'org']);
    const stem =
      labels.length >= 3 && genericSecondLevel.has(labels[labels.length - 2])
        ? labels[labels.length - 3]
        : labels[labels.length - 2] ?? labels[0];
    const cleaned = stem
      .replace(/[-_]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!cleaned || cleaned.length < 2) return null;

    return cleaned
      .split(' ')
      .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
      .join(' ');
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

  private looksLikePageTitleInsteadOfCompany(name: string): boolean {
    const value = name.trim().toLowerCase();
    if (!value) return false;
    if (this.looksLikeProductPageTitle(name)) return true;
    if (value.split(/\s+/).length >= 5) return true;
    return /\b(best|top|near me|reviews?|guide|buyers? guide|buying guide|sale|deals?|shop|collection|collections|category|categories|products?|suppliers?|wholesalers?|distributors?|retailers?|companies|stores?)\b/i.test(
      value,
    );
  }

  private looksLikeProductPageTitle(name: string): boolean {
    const value = name.trim().toLowerCase();
    if (!value) return false;
    return (
      /\b(shirts?|dress shirts?|button[-\s]?down|casual shirts?|formal)\b/.test(
        value,
      ) &&
      (/\b(men'?s|women'?s|mens|womens)\b/.test(value) ||
        /^(premium|performance|shirts? for|button[-\s]?down shirts?)/.test(
          value,
        ))
    );
  }

  private withResolvedCompanyName(
    payload: WebsiteLeadPayload,
  ): WebsiteLeadPayload {
    const fallback =
      this.displayCompanyNameFromUrl(payload.domain) ??
      this.displayCompanyNameFromUrl(payload.sourceUrl) ??
      this.displayCompanyNameFromUrl(payload.contactUrl);
    if (!fallback) return payload;

    if (
      !this.looksLikeCompanyName(payload.companyName) ||
      this.looksLikeProductPageTitle(payload.companyName) ||
      (!this.companyNameMatchesUrlIdentity(payload.companyName, fallback) &&
        this.looksLikePageTitleInsteadOfCompany(payload.companyName))
    ) {
      return { ...payload, companyName: fallback };
    }

    return payload;
  }

  private hasContactSignal(
    payload: WebsiteLeadPayload,
    businessEmails: string[],
  ): boolean {
    return (
      businessEmails.length > 0 ||
      !!payload.contactUrl?.trim() ||
      !!payload.sourceUrl?.trim()
    );
  }

  private isCompanyCandidate(payload: WebsiteLeadPayload): boolean {
    const candidate = this.withResolvedCompanyName(payload);
    if (!this.looksLikeCompanyName(candidate.companyName)) {
      return false;
    }
    if (this.isIrrelevantDomain(candidate)) {
      return false;
    }
    if (
      candidate.sourceType === LeadSourceType.DIRECTORY &&
      this.isDirectoryListingCompany(candidate)
    ) {
      return false;
    }

    const summary = (candidate.initialSummary ?? '').replace(
      /^Apify Google Search result captured for query:[^|]*(?:\|\s*)?/i,
      '',
    );
    const text = [
      candidate.companyName,
      summary,
      candidate.searchQuery ?? '',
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
    @Optional()
    @InjectRepository(QuerySet)
    private readonly querySets?: Repository<QuerySet>,
  ) {}

  private isTier2Enabled(): boolean {
    return String(this.config.get('TIER2_ENABLED') ?? 'true') !== 'false';
  }

  private persistConcurrency(): number {
    return clampInt(
      this.config.get('SCRAPER_PERSIST_CONCURRENCY'),
      12,
      1,
      32,
    );
  }

  private tier2Concurrency(): number {
    return clampInt(
      this.config.get('TIER2_CONCURRENCY_PER_JOB'),
      2,
      1,
      8,
    );
  }

  async execute(job: ScrapeJob): Promise<ScrapeExecutionResult> {
    const profile = await this.resolveProfileForJob(job);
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

  private async resolveProfileForJob(
    job: ScrapeJob,
  ): Promise<ProductProfile | null> {
    if (job.querySetId && this.querySets) {
      const querySet = await this.querySets.findOne({
        where: { id: job.querySetId },
      });
      if (querySet?.productProfileId) {
        const profile = await this.profiles.findOne({
          where: { id: querySet.productProfileId },
        });
        if (profile) return profile;
        this.logger.warn(
          `Product profile ${querySet.productProfileId} not found for scrape job ${job.id}; falling back to latest profile`,
        );
      }
    }

    const [profile] = await this.profiles.find({
      order: { updatedAt: 'DESC' },
      take: 1,
    });
    return profile ?? null;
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

    const tier2Candidates: WebsiteLeadPayload[] = [];
    for (const payload of payloads) {
      if (
        !this.isCompanyCandidate(payload) ||
        this.nonCommercialSiteReason(payload, profile)
      ) {
        tier2SkipCount++;
        continue;
      }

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

      tier2Candidates.push(payload);
    }

    if (tier2Candidates.length > 0) {
      const agentResults = await mapConcurrent(
        tier2Candidates,
        this.tier2Concurrency(),
        async (payload) => ({
          payload,
          result: await this.tier2Agent.run({
            scrapeJobId,
            companyUrl: payload.sourceUrl,
            seed: payload,
            sourceType: payload.sourceType,
            profile,
            persistLead: (nextPayload) =>
              this.persistLead(nextPayload, profile, scrapeJobId),
          }),
        }),
      );

      for (const { payload, result } of agentResults) {
        if (result.persisted) {
          leadsFound++;
          tier2SuccessCount++;
          maxScore = Math.max(maxScore, result.score);
        } else {
          directCandidates.push(payload);
          tier2SkipCount++;
        }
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

    return mapConcurrent(payloads, this.persistConcurrency(), (payload) =>
      this.persistLead(payload, profile, scrapeJobId),
    );
  }

  private async runGoogleSearch(
    scrapeJobId: string,
    query: string,
    profile: ProductProfile | null,
  ): Promise<ScrapeExecutionResult> {
    const payloads = await this.googleSearch.searchToLeads(query);
    const tier2Enabled = this.isTier2Enabled();
    const directCandidates: WebsiteLeadPayload[] = [];
    const tier2Candidates: WebsiteLeadPayload[] = [];
    let tier2SuccessCount = 0;
    let tier2SkipCount = 0;

    for (const payload of payloads) {
      if (
        !this.isCompanyCandidate(payload) ||
        this.nonCommercialSiteReason(payload, profile)
      ) {
        tier2SkipCount++;
        continue;
      }

      const businessEmails = filterCompanyBusinessEmails(
        payload.emails ?? [],
        payload.domain ?? payload.sourceUrl,
      );
      if (businessEmails.length > 0) {
        directCandidates.push({ ...payload, emails: businessEmails });
        continue;
      }

      if (!tier2Enabled) {
        directCandidates.push(payload);
        tier2SkipCount++;
        continue;
      }

      tier2Candidates.push(payload);
    }

    let leadsFound = 0;
    let maxScore = 0;

    if (tier2Candidates.length > 0) {
      const agentResults = await mapConcurrent(
        tier2Candidates,
        this.tier2Concurrency(),
        async (payload) => ({
          payload,
          result: await this.tier2Agent.run({
            scrapeJobId,
            companyUrl: payload.contactUrl || payload.sourceUrl,
            seed: payload,
            sourceType: payload.sourceType,
            profile,
            persistLead: (nextPayload) =>
              this.persistLead(nextPayload, profile, scrapeJobId),
          }),
        }),
      );

      for (const { payload, result } of agentResults) {
        if (result.persisted) {
          leadsFound++;
          tier2SuccessCount++;
          maxScore = Math.max(maxScore, result.score);
        } else {
          directCandidates.push(payload);
          tier2SkipCount++;
        }
      }
    }

    if (directCandidates.length > 0) {
      const results = await this.persistLeadsBatch(
        directCandidates,
        profile,
        scrapeJobId,
      );

      for (const result of results) {
        if (!result.persisted) continue;
        leadsFound++;
        maxScore = Math.max(maxScore, result.score);
      }
    }

    return {
      leadsFound,
      maxScore,
      tier1SuccessCount: Math.max(0, leadsFound - tier2SuccessCount),
      tier2SuccessCount,
      tier2SkipCount,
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
    const payload = this.withResolvedCompanyName(p);
    const businessEmails = filterCompanyBusinessEmails(
      payload.emails ?? [],
      payload.domain ?? payload.sourceUrl,
    );

    if (!this.isCompanyCandidate(payload)) {
      this.logger.debug(
        `Lead rejected by company identity gate: ${payload.companyName} (${payload.sourceUrl})`,
      );
      return { persisted: false, score: 0 };
    }

    if (!this.hasContactSignal(payload, businessEmails)) {
      this.logger.debug(
        `Lead rejected due to missing contact signals: ${payload.companyName} (${payload.sourceUrl})`,
      );
      return { persisted: false, score: 0 };
    }

    const hasExplicitLocation = !!payload.location?.trim();
    if (
      hasExplicitLocation &&
      !matchesTargetRegion(payload.location, profile, {
        domain: payload.domain,
        sourceUrl: payload.sourceUrl,
        contactUrl: payload.contactUrl,
      })
    ) {
      this.logger.debug(
        `Lead rejected by region gate: ${payload.companyName} (${payload.sourceUrl}) location=${payload.location ?? 'unknown'} search=${payload.searchQuery ?? 'none'}`,
      );
      return { persisted: false, score: 0 };
    }

    const nonCommercialReason = this.nonCommercialSiteReason(payload, profile);
    if (nonCommercialReason) {
      this.logger.debug(
        `Lead rejected by non-commercial site gate (${nonCommercialReason}): ${payload.companyName} (${payload.sourceUrl})`,
      );
      return { persisted: false, score: 0 };
    }

    const fit = this.evaluateWholesaleFit(payload, profile);
    if (!fit.accepted && this.isHardWholesaleRejection(fit.reason)) {
      this.logger.debug(
        `Lead rejected by wholesale fit gate (${fit.reason}): ${payload.companyName} (${payload.sourceUrl})`,
      );
      return { persisted: false, score: 0 };
    }
    if (!fit.accepted) {
      this.logger.debug(
        `Lead kept for scoring despite weak wholesale-fit (${fit.reason}): ${payload.companyName} (${payload.sourceUrl})`,
      );
    }

    const specificProductCategorySignal =
      this.hasSpecificProductCategorySignal(payload, profile);
    const hasBuyerChannelEvidence = this.hasBuyerChannelEvidence(payload);
    const productOnlyWeakEvidence =
      specificProductCategorySignal && !fit.accepted && !hasBuyerChannelEvidence;
    const strongHeuristicFit =
      fit.accepted &&
      specificProductCategorySignal &&
      hasBuyerChannelEvidence &&
      businessEmails.length > 0;
    const fitVerification = strongHeuristicFit
      ? {
          accepted: true,
          score: 62,
          summary:
            payload.initialSummary ||
            `Heuristic fit gate passed. Reason: ${fit.reason}.`,
          industry: payload.industry,
          poorFitSignals: [] as string[],
          reason: 'strong_heuristic_fit',
          aiUsed: false,
          cacheHit: false,
        }
      : await this.fitVerifier.verify({
          scrapeJobId,
          payload,
          profile,
          heuristicAccepted: fit.accepted,
          heuristicReason: fit.reason,
        });

    const shouldPersistSoftFit =
      !productOnlyWeakEvidence &&
      (fitVerification.accepted ||
      (fit.accepted &&
        fitVerification.score >= 35 &&
        specificProductCategorySignal &&
        !fitVerification.poorFitSignals.some((signal) =>
          [
            'channel_mismatch',
            'category_unknown',
            'operational_gap',
            'strategic_limited',
            'seller_only_storefront',
            'own_brand_only',
            'no_wholesale_program',
            'no_reseller_channel',
          ].includes(signal),
        )) ||
      ((fit.accepted || specificProductCategorySignal) &&
        fitVerification.score >= 45 &&
        hasBuyerChannelEvidence &&
        !fitVerification.poorFitSignals.some((signal) =>
          [
            'channel_mismatch',
            'category_unknown',
            'operational_gap',
            'strategic_limited',
            'seller_only_storefront',
            'own_brand_only',
            'no_wholesale_program',
            'no_reseller_channel',
          ].includes(signal),
        )));

    if (!shouldPersistSoftFit) {
      this.logger.debug(
        `Lead rejected by fit verifier (${fitVerification.reason}): ${payload.companyName} (${payload.sourceUrl}) score=${fitVerification.score}`,
      );
      return { persisted: false, score: fitVerification.score };
    }

    if (!fitVerification.accepted) {
      this.logger.debug(
        `Lead kept for manual review after soft fit verifier rejection (${fitVerification.reason}): ${payload.companyName} (${payload.sourceUrl}) score=${fitVerification.score}`,
      );
    }

    const dto: CreateLeadDto = {
      companyName: payload.companyName,
      productName: profile?.productName ?? undefined,
      domain: payload.domain ?? undefined,
      industry: fitVerification.industry ?? payload.industry,
      location: payload.location,
      sourceUrl: payload.sourceUrl,
      sourceType: payload.sourceType,
      emails: businessEmails,
      consentBasisUrl: payload.consentBasisUrl,
      contactUrl: payload.contactUrl || payload.sourceUrl,
      initialSummary: payload.initialSummary || undefined,
      summary: fitVerification.summary || payload.initialSummary || undefined,
      score: fitVerification.accepted
        ? fitVerification.score
        : Math.max(35, Math.min(49, fitVerification.score)),
      poorFitSignals: Array.from(
        new Set([
          ...fitVerification.poorFitSignals,
          ...(fitVerification.accepted ? [] : ['manual_review_recommended']),
        ]),
      ),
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
    const nonCommercialReason = this.nonCommercialSiteReason(payload, profile);
    if (nonCommercialReason) {
      return { accepted: false, reason: nonCommercialReason };
    }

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
    const ownBrandOnlySignals =
      /(only\s+our\s+brand|our\s+own\s+brand|in[-\s]?house\s+brand|exclusive\s+to\s+our\s+brand|we\s+(design|manufacture|produce)\s+our\s+own\s+brand)/i;
    const noWholesaleSignals =
      /(retail\s+only|consumer\s+only|not\s+for\s+resale|no\s+wholesale|do\s+not\s+sell\s+wholesale|we\s+do\s+not\s+offer\s+wholesale|direct\s+to\s+consumer\s+only|d2c\s+only)/i;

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
    const hasDirectKeywordFit = profileKeywords.some((k) =>
      observableText.includes(k),
    );
    const hasIndustryFit = profileIndustries.some((i) =>
      combinedText.includes(i),
    );
    const hasDirectIndustryFit = profileIndustries.some((i) =>
      observableText.includes(i),
    );
    const hasDirectFamilySignal = this.hasDirectProductFamilySignal(
      payload,
      profile,
    );

    const looksLikeBrandOwner = brandOwnerSignals.test(observableText);
    const looksLikeStorefront = storefrontSignals.test(observableText);
    const hasOwnBrandOnlySignal = ownBrandOnlySignals.test(observableText);
    const hasNoWholesaleSignal = noWholesaleSignals.test(observableText);
    const sellerOnlyEvidenceCount = [
      looksLikeBrandOwner,
      looksLikeStorefront,
      hasOwnBrandOnlySignal,
      hasNoWholesaleSignal,
    ].filter(Boolean).length;
    const hasRoleBasedSalesEmail = (payload.emails ?? []).some((email) =>
      /^(sales|wholesale|distribution|dealer|procurement|purchasing|commercial|partner|bizdev|business|orders?)@/i.test(
        email,
      ),
    );
    const hasResellerChannelSignal =
      /(distributor|reseller|wholesale|procurement|purchasing|private\s*label|dealer|stockist|retail\s+partners?)/i.test(
        observableText,
      );
    const hasRetailBuyerChannelSignal =
      this.isRetailBuyerFamily(profile) &&
      /\b(retailers?|retail stores?|shops?|boutiques?|e-?commerce|shopify|marketplace sellers?|department stores?|category buyers?|apparel buyers?|clothing stores?|pet stores?|farm stores?|hardware stores?|sporting goods stores?|garden centers?)\b/i.test(
        observableText,
      );
    const buyerIntentMet =
      hasBuyerChannelSignal ||
      hasRoleBasedSalesEmail ||
      hasResellerChannelSignal ||
      hasRetailBuyerChannelSignal;
    const categoryMismatch = this.productCategoryMismatchReason(
      payload,
      profile,
    );
    const hasCompanyCategoryEvidence =
      this.hasSpecificProductCategorySignal(payload, profile) ||
      hasDirectKeywordFit ||
      hasDirectIndustryFit;

    if (categoryMismatch) {
      return { accepted: false, reason: categoryMismatch };
    }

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

    if (hasOwnBrandOnlySignal && !buyerIntentMet && sellerOnlyEvidenceCount >= 2) {
      return { accepted: false, reason: 'brand_owner_not_reseller' };
    }

    if (hasNoWholesaleSignal && !buyerIntentMet && sellerOnlyEvidenceCount >= 2) {
      return {
        accepted: false,
        reason: 'seller_only_no_channel_buying_signal',
      };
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
      !hasRetailBuyerChannelSignal &&
      !(hasB2BSignal && (hasKeywordFit || hasIndustryFit))
    ) {
      return { accepted: false, reason: 'missing_wholesale_or_b2b_fit_signal' };
    }

    if (profile && !(hasKeywordFit || hasIndustryFit || hasDirectFamilySignal)) {
      return { accepted: false, reason: 'outside_product_profile_target' };
    }

    if (profile && !hasCompanyCategoryEvidence) {
      return { accepted: false, reason: 'missing_company_category_evidence' };
    }

    return { accepted: true, reason: 'qualified_wholesale_buyer' };
  }
}
