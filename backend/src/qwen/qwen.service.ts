import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
// @ts-ignore
const { default: OpenAI } = require('openai');
import { ProductProfile } from '../entities/product-profile.entity';
import { QuerySourceType } from '../entities/enums';
import { resolveAiModel, resolveOpenRouterApiKey } from './openrouter.config';

export type EnrichmentResult = {
  industry: string;
  summary: string;
  score: number;
  poorFitSignals: string[];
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

export type BuyerPersona = {
  id: string;
  name: string;
  businessType: string;
  reasoning: string;
};

export type PersonaQuerySet = {
  id: string;
  queries: {
    googleMaps: string[];
    openWeb: string[];
    directories: string[];
  };
};

export type QueryGenerationMode = 'standard' | 'extended';

type QueryGenerationConfig = {
  googleMapsCount: number;
  openWebCount: number;
  directoriesCount: number;
};

type ProductFamily = 'apparel' | 'software' | 'services' | 'general';

@Injectable()
export class QwenService {
  private readonly logger = new Logger(QwenService.name);
  private readonly client: any;
  private readonly model: string;

  constructor(private readonly config: ConfigService) {
    const key = resolveOpenRouterApiKey(this.config);
    if (!key) {
      this.logger.warn('OpenRouter API key is not set; enrichment will return placeholders.');
      this.client = null;
      this.model = '';
      return;
    }

    this.model = resolveAiModel(this.config);

    this.client = new OpenAI({
      apiKey: key,
      baseURL: 'https://openrouter.ai/api/v1',
    });
  }

  private async generateText(prompt: string): Promise<string> {
    if (!this.client) {
      throw new Error('Qwen is not configured');
    }

    try {
      const completion = await this.client.chat.completions.create({
        model: this.model,
        max_tokens: 1024,
        messages: [
          {
            role: 'user',
            content: prompt,
          },
        ],
      });

      const text = completion?.choices?.[0]?.message?.content;
      if (typeof text === 'string' && text.trim().length > 0) {
        return text.trim();
      }

      throw new Error('Unexpected response format from Qwen');
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(`Qwen API error: ${message}`);
    }
  }

  private async generateTextWithSystem(systemPrompt: string, userPrompt: string, maxTokens = 1400): Promise<string> {
    if (!this.client) {
      throw new Error('Qwen is not configured');
    }

    try {
      const completion = await this.client.chat.completions.create({
        model: this.model,
        max_tokens: maxTokens,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      });

      const text = completion?.choices?.[0]?.message?.content;
      if (typeof text === 'string' && text.trim().length > 0) {
        return text.trim();
      }

      throw new Error('Unexpected response format from Qwen');
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(`Qwen API error: ${message}`);
    }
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
    if (/(t-?shirt|tee|shirt|button[- ]?up|blouse|hoodie|jacket|sweater|apparel|clothing|garment|textile|fabric|uniform|fashion)/i.test(lc)) {
      return 'apparel';
    }
    if (/(software|saas|platform|app|crm|crm|crm|ai|tool|dashboard|automation|api|system)/i.test(lc)) {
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
    const categories = ['Basic Apparel', 'Value Clothing', 'Private Label Apparel'];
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
    return values.some((v) => /(apparel|clothing|garment|fashion|shirt|t-?shirt|tee|uniform|textile|fabric|boutique|retail|wholesale)/i.test(v));
  }

  private hasSoftwareFinanceSignal(values: string[]): boolean {
    return values.some((v) => /(software|saas|tech|finance|fintech|accounting|bank|insurance|platform|ai|automation|crm|it services)/i.test(v));
  }

  private countMatches(text: string, values: string[]): number {
    return values.reduce((count, raw) => {
      const value = String(raw ?? '').trim().toLowerCase();
      if (!value) return count;
      return text.includes(value) ? count + 1 : count;
    }, 0);
  }

  private scoreFit(
    raw: { companyName: string; descriptionSnippet?: string; location?: string },
    profile: ProductProfile,
  ): number {
    const family = this.detectProductFamily(profile.productName);
    const text = [raw.companyName, raw.descriptionSnippet ?? '', raw.location ?? '', profile.description]
      .join(' ')
      .toLowerCase();

    const keywordHits = this.countMatches(text, profile.fitKeywords);
    const industryHits = this.countMatches(text, profile.targetIndustries);
    const regionHits = this.countMatches(text, profile.targetRegions);
    const businessIntent = /\b(wholesale|bulk|distributor(s)?|reseller(s)?|supplier(s)?|procurement|purchasing|b2b|trade|dealer(s)?)\b/i.test(
      text,
    );
    const apparelSignal = /\b(apparel|clothing|garment|fashion|shirt|t-?shirt|tee|uniform|textile|fabric|boutique|retail)\b/i.test(
      text,
    );
    const softwareFinanceSignal = /\b(software|saas|tech|fintech|finance|accounting|bank|insurance|crm|it services|platform|automation|ai)\b/i.test(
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

    for (const candidate of attempts) {
      try {
        return JSON.parse(candidate) as T;
      } catch {
        // Keep trying additional candidates.
      }
    }

    throw new Error('Unable to parse model JSON response');
  }

  private keywordFallback(productName: string, maxQueries: number, preferredRegion?: string): TargetingSuggestion {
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
      add(keywords, 'talent acquisition', 'candidate screening', 'ATS workflow');
    }
    if (/(sales|crm|pipeline|outbound|lead)/i.test(lc)) {
      add(categories, 'Sales Tech', 'CRM');
      add(industries, 'professional services', 'software and IT services', 'marketing and advertising');
      add(keywords, 'pipeline management', 'sales operations', 'lead generation');
    }
    if (/(fintech|payment|invoice|accounting|bookkeep|billing)/i.test(lc)) {
      add(categories, 'Fintech', 'Accounting Software');
      add(industries, 'financial services', 'accounting', 'insurance');
      add(keywords, 'payments', 'accounts receivable', 'financial operations');
    }
    if (/(health|clinic|medical|ehr|patient)/i.test(lc)) {
      add(categories, 'HealthTech', 'Clinical Operations Software');
      add(industries, 'healthcare providers', 'medical practices', 'hospital systems');
      add(keywords, 'care operations', 'patient workflow', 'clinical efficiency');
    }
    if (/(education|edtech|school|student|learning|lms)/i.test(lc)) {
      add(categories, 'EdTech', 'Learning Platform');
      add(industries, 'higher education', 'K-12 education', 'training services');
      add(keywords, 'learning management', 'student engagement', 'course delivery');
    }
    if (/(logistics|supply chain|warehouse|fleet|shipping)/i.test(lc)) {
      add(categories, 'Supply Chain Software', 'Logistics Tech');
      add(industries, 'transportation and logistics', 'warehousing', 'manufacturing');
      add(keywords, 'route optimization', 'inventory flow', 'fleet operations');
    }

    if (industries.length === 0) {
      add(categories, 'B2B SaaS');
      add(industries, 'professional services', 'software and IT services', 'mid-market businesses');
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
      !region || new RegExp(`\\b${regionEscaped}\\b`, 'i').test(q) || q.toLowerCase().includes(region.toLowerCase());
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
      if (out.some((existing) => existing.toLowerCase() === v.toLowerCase())) continue;
      out.push(v);
    }

    return out.slice(0, target);
  }

  private normalizePersonaId(rawId: string, index: number): string {
    const normalized = rawId.trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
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

  private extractCategoryAnchor(productName: string, productCategory: string): string {
    const fromCategory = this.toCleanWords(productCategory)
      .filter((w) => !['basic', 'general', 'other', 'misc', 'miscellaneous'].includes(w));
    if (fromCategory.length >= 1) {
      return fromCategory.slice(0, 2).join(' ');
    }
    const fromProduct = this.toCleanWords(productName).filter(
      (w) => !['mens', 'womens', 'women', 'men', 'button', 'down', 'pack', 'size'].includes(w),
    );
    return fromProduct.slice(0, 2).join(' ') || 'business';
  }

  private containsAny(text: string, words: string[]): boolean {
    return words.some((w) => text.includes(w));
  }

  private refineBusinessType(
    persona: BuyerPersona,
    productName: string,
    productCategory: string,
  ): string {
    const family = this.detectProductFamily(`${productName} ${productCategory}`);
    const combined = `${persona.name} ${persona.businessType} ${persona.reasoning}`.toLowerCase();
    const existing = persona.businessType.trim().toLowerCase();
    const anchor = this.extractCategoryAnchor(productName, productCategory);

    if (family === 'apparel') {
      if (this.containsAny(combined, ['uniform', 'corporate'])) return 'corporate uniform distributors';
      if (this.containsAny(combined, ['hospitality', 'hotel', 'restaurant'])) return 'hospitality uniform suppliers';
      if (this.containsAny(combined, ['workwear', 'industrial', 'staffing'])) return 'workwear distributors';
      if (this.containsAny(combined, ['private label', 'label', 'brand'])) return 'private label apparel buyers';
      if (this.containsAny(combined, ['institution', 'school', 'government'])) return 'institutional uniform procurement programs';
      if (this.containsAny(combined, ['retail', 'discount', 'value'])) return 'value apparel retail buyers';
      if (this.containsAny(combined, ['import', 'export', 'trade'])) return 'apparel import export traders';
      if (/(apparel|clothing|uniform|garment|textile|menswear|workwear)/i.test(existing)) {
        return existing;
      }
      return `${anchor} apparel distributors`;
    }

    if (family === 'software') {
      if (this.containsAny(combined, ['reseller', 'partner', 'channel'])) return 'software resellers and channel partners';
      if (this.containsAny(combined, ['consult', 'integrator', 'implementation'])) return 'systems integrators and implementation consultancies';
      if (this.containsAny(combined, ['it', 'managed', 'msp'])) return 'managed service providers and it services firms';
      if (this.containsAny(combined, ['enterprise', 'procurement', 'buyer'])) return 'enterprise software procurement teams';
      if (this.containsAny(combined, ['outsource', 'operations', 'service'])) return 'outsourced operations service providers';
      if (/(software|saas|platform|technology|it services)/i.test(existing)) {
        return existing;
      }
      return `${anchor} software procurement teams`;
    }

    if (family === 'services') {
      if (this.containsAny(combined, ['agency', 'consult'])) return `${anchor} consulting buyers`;
      if (this.containsAny(combined, ['enterprise', 'procurement'])) return `${anchor} enterprise procurement teams`;
      if (this.containsAny(combined, ['reseller', 'partner'])) return `${anchor} reseller partners`;
      if (/(services|consulting|agency|outsourcing)/i.test(existing)) {
        return existing;
      }
      return `${anchor} service procurement teams`;
    }

    if (this.containsAny(combined, ['import', 'export', 'trade'])) return `${anchor} import export traders`;
    if (this.containsAny(combined, ['private label', 'label', 'brand'])) return `${anchor} private label buyers`;
    if (this.containsAny(combined, ['institution', 'school', 'government'])) return `${anchor} institutional procurement programs`;
    if (this.containsAny(combined, ['retail', 'store', 'chain'])) return `${anchor} retail buyers`;
    if (this.containsAny(combined, ['distributor', 'distribution'])) return `${anchor} distributors`;
    if (this.containsAny(combined, ['wholesale', 'wholesaler'])) return `${anchor} wholesalers`;

    return `${anchor} distributors`;
  }

  private refinePersonas(personas: BuyerPersona[], productName: string, productCategory: string): BuyerPersona[] {
    const seenBusinessTypes = new Set<string>();
    const refined: BuyerPersona[] = [];

    for (const [index, persona] of personas.entries()) {
      const businessType = this.refineBusinessType(persona, productName, productCategory);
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

  private fallbackBuyerPersonas(productName: string, productCategory: string): BuyerPersona[] {
    const category = productCategory.trim() || productName.trim();
    const family = this.detectProductFamily(`${productName} ${productCategory}`);
    if (family === 'apparel') {
      return [
        {
          id: 'persona_001',
          name: 'Corporate Uniform Supplier',
          businessType: 'corporate uniform distributors',
          reasoning: 'Corporate programs outfit staff in standardized apparel at recurring bulk volumes.',
        },
        {
          id: 'persona_002',
          name: 'Hospitality Uniform Outfitter',
          businessType: 'hospitality uniform suppliers',
          reasoning: 'Hotels and restaurants maintain front-of-house dress code programs that require frequent replenishment.',
        },
        {
          id: 'persona_003',
          name: 'Workwear Distributor',
          businessType: 'workwear distributors',
          reasoning: 'Workwear channels bundle shirts into broader catalogs sold to employers and crews.',
        },
        {
          id: 'persona_004',
          name: 'Value Retail Buyer',
          businessType: 'discount clothing retailers',
          reasoning: 'Value-focused chains buy reliable basics in large lots for resale at lower price points.',
        },
        {
          id: 'persona_005',
          name: 'Institutional Buyer',
          businessType: 'school and government uniform programs',
          reasoning: 'Institutions run standardized dress requirements and procure apparel through centralized bulk purchasing.',
        },
        {
          id: 'persona_006',
          name: 'Private Label Buyer',
          businessType: 'private label apparel buyers',
          reasoning: 'Private-label programs source base garments in quantity and customize them for brand lines.',
        },
      ];
    }

    return [
      {
        id: 'persona_001',
        name: 'Regional Distributor',
        businessType: `${category} distributors`,
        reasoning: 'Distributors aggregate demand from many buyers and purchase stock in larger recurring volumes.',
      },
      {
        id: 'persona_002',
        name: 'Specialty Wholesaler',
        businessType: `${category} wholesalers`,
        reasoning: 'Wholesalers buy inventory in bulk to resell to local stores, dealers, and business accounts.',
      },
      {
        id: 'persona_003',
        name: 'Institutional Program Buyer',
        businessType: `${category} institutional procurement`,
        reasoning: 'Institutional programs procure standardized products in batch cycles to support operations.',
      },
      {
        id: 'persona_004',
        name: 'Private Label Program',
        businessType: `${category} private label sourcing`,
        reasoning: 'Private-label teams source base products for brand-specific packaging and resale.',
      },
      {
        id: 'persona_005',
        name: 'Import Export Trader',
        businessType: `${category} import export traders`,
        reasoning: 'Trade intermediaries buy in larger lots for redistribution across multiple markets.',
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
    const location = region.split(',')[0]?.trim().toLowerCase() || region.trim().toLowerCase();
    const locationWords = location.split(/\s+/).filter(Boolean);
    const productWords = productName
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 2);
    const bannedMaps = new Set(['buyer', 'buyers', 'wholesale', 'purchasing', 'procurement', 'bulk']);
    const words = clean.split(/\s+/).filter(Boolean);

    if (sourceType === QuerySourceType.GOOGLE_MAPS) {
      const kept = words.filter(
        (w) => !bannedMaps.has(w) && !productWords.includes(w) && !locationWords.includes(w),
      );
      let queryWords = kept.slice(0, Math.max(1, 5 - Math.max(locationWords.length, 1)));
      while (queryWords.length + Math.max(locationWords.length, 1) < 3) {
        queryWords.push('suppliers');
      }
      const finalWords = [...queryWords, ...(locationWords.length ? locationWords : ['canada'])].slice(0, 5);
      return finalWords.join(' ');
    }

    if (sourceType === QuerySourceType.OPEN_WEB) {
      const out = [...words];
      const regionLower = region.trim().toLowerCase();
      if (regionLower && !out.join(' ').includes(regionLower)) {
        out.push(...regionLower.split(/\s+/));
      }
      while (out.length < 5) {
        out.push('supplier');
      }
      return out.slice(0, 10).join(' ');
    }

    const regionAllWords = region
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter(Boolean);
    const directoryWords = words.filter(
      (w) => !regionAllWords.includes(w) && !locationWords.includes(w) && !productWords.includes(w),
    );
    while (directoryWords.length < 2) {
      directoryWords.push('supplier');
    }
    return directoryWords.slice(0, 4).join(' ');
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

    const googleMaps = [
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
        googleMaps: this.normalize(
          googleMaps.map((q) => this.sanitizeQueryBySource(QuerySourceType.GOOGLE_MAPS, q, region, persona, productName)),
          config.googleMapsCount,
        ).slice(0, config.googleMapsCount),
        openWeb: this.normalize(
          openWeb.map((q) => this.sanitizeQueryBySource(QuerySourceType.OPEN_WEB, q, region, persona, productName)),
          config.openWebCount,
        ).slice(0, config.openWebCount),
        directories: this.normalize(
          directories.map((q) => this.sanitizeQueryBySource(QuerySourceType.DIRECTORIES, q, region, persona, productName)),
          config.directoriesCount,
        ).slice(0, config.directoriesCount),
      },
    };
  }

  private resolveQueryGenerationConfig(mode: QueryGenerationMode = 'standard'): QueryGenerationConfig {
    if (mode === 'extended') {
      return {
        googleMapsCount: 5,
        openWebCount: 4,
        directoriesCount: 3,
      };
    }

    return {
      googleMapsCount: 3,
      openWebCount: 2,
      directoriesCount: 2,
    };
  }

  async reasonBuyerPersonas(productName: string, productCategory: string, region: string): Promise<BuyerPersona[]> {
    if (!this.client) {
      return this.fallbackBuyerPersonas(productName, productCategory);
    }

    const systemPrompt = `You are a B2B market analyst. Your job is to identify all categories
of businesses that would purchase a given product in bulk quantities
for commercial or operational use.

Think broadly. Consider: distributors, uniform programs, institutional
buyers, hospitality, staffing, retail, import/export, private label.

Return ONLY valid JSON. No preamble, no markdown, no explanation
outside the JSON structure.`;

    const userPrompt = `Product: ${productName}
Product Category: ${productCategory}
Target Region: ${region}

Identify all business buyer personas for this product.

Rules:
- businessType must be a concrete business channel label that directly fits this product category.
- Avoid vague labels like "buyers", "businesses", "companies", or "procurement" without a sector/channel.
- Prefer role-accurate labels such as distributors, uniform suppliers, wholesalers, import/export traders, private label buyers, or integrators.

Return JSON:
{
  "personas": [
    {
      "id": "persona_001",
      "name": string,
      "businessType": string,
      "reasoning": string
    }
  ]
}`;

    try {
      const text = await this.generateTextWithSystem(systemPrompt, userPrompt, 1300);
      const parsed = this.parseModelJson<{ personas?: Array<Record<string, unknown>> }>(text);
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

      const refined = this.refinePersonas(personas, productName, productCategory);

      if (refined.length >= 2) {
        return refined.slice(0, 12);
      }

      return this.refinePersonas(
        this.fallbackBuyerPersonas(productName, productCategory),
        productName,
        productCategory,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`Qwen persona reasoning failed: ${message}`);
      return this.refinePersonas(
        this.fallbackBuyerPersonas(productName, productCategory),
        productName,
        productCategory,
      );
    }
  }

  async generateQueriesForPersonas(
    productName: string,
    region: string,
    personas: BuyerPersona[],
    mode: QueryGenerationMode = 'standard',
  ): Promise<PersonaQuerySet[]> {
    const config = this.resolveQueryGenerationConfig(mode);
    if (!personas.length) {
      return [];
    }

    if (!this.client) {
      return personas.map((persona) => this.fallbackQueriesForPersona(persona, productName, region, config));
    }

    const systemPrompt = `You are a search query specialist for B2B lead generation scraping.
You generate search queries that find real businesses, not buyer intent phrases.

Query rules by source:
- googleMaps: 3-5 words, "{business category} {location}",
  never include product name or buyer intent words
- openWeb: 5-10 words, category plus product type plus location,
  used as a Google search string
- directories: 2-4 words, industry category only, no location

Query counts:
- googleMaps: ${config.googleMapsCount} queries
- openWeb: ${config.openWebCount} queries
- directories: ${config.directoriesCount} queries

Return ONLY valid JSON. No preamble, no markdown.`;

    const userPrompt = `Product: ${productName}
Region: ${region}
Personas: ${JSON.stringify(personas)}

Generate search queries for each persona across all three source types.

Return JSON:
{
  "personas": [
    {
      "id": string,
      "queries": {
        "googleMaps": string[],
        "openWeb": string[],
        "directories": string[]
      }
    }
  ]
}`;

    try {
      const text = await this.generateTextWithSystem(systemPrompt, userPrompt, 1600);
      const parsed = this.parseModelJson<{ personas?: Array<Record<string, unknown>> }>(text);
      const byId = new Map<string, Record<string, unknown>>();
      for (const row of parsed.personas ?? []) {
        const id = String(row.id ?? '').trim().toLowerCase();
        if (!id) continue;
        byId.set(id, row);
      }

      return personas.map((persona) => {
        const row = byId.get(persona.id.toLowerCase());
        const rawQueries = (row?.queries ?? {}) as Record<string, unknown>;
        const fallback = this.fallbackQueriesForPersona(persona, productName, region, config);

        const googleMaps = this.normalize(
          [
            ...((Array.isArray(rawQueries.googleMaps) ? rawQueries.googleMaps : []).map(String)),
            ...fallback.queries.googleMaps,
          ].map((q) => this.sanitizeQueryBySource(QuerySourceType.GOOGLE_MAPS, q, region, persona, productName)),
          config.googleMapsCount,
        ).slice(0, config.googleMapsCount);

        const openWeb = this.normalize(
          [
            ...((Array.isArray(rawQueries.openWeb) ? rawQueries.openWeb : []).map(String)),
            ...fallback.queries.openWeb,
          ].map((q) => this.sanitizeQueryBySource(QuerySourceType.OPEN_WEB, q, region, persona, productName)),
          config.openWebCount,
        ).slice(0, config.openWebCount);

        const directories = this.normalize(
          [
            ...((Array.isArray(rawQueries.directories) ? rawQueries.directories : []).map(String)),
            ...fallback.queries.directories,
          ].map((q) => this.sanitizeQueryBySource(QuerySourceType.DIRECTORIES, q, region, persona, productName)),
          config.directoriesCount,
        ).slice(0, config.directoriesCount);

        return {
          id: persona.id,
          queries: {
            googleMaps,
            openWeb,
            directories,
          },
        };
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`Qwen query generation failed: ${message}`);
      return personas.map((persona) => this.fallbackQueriesForPersona(persona, productName, region, config));
    }
  }

  async generatePersonaQuerySet(
    productName: string,
    productCategory: string,
    region: string,
    mode: QueryGenerationMode = 'standard',
  ): Promise<Array<BuyerPersona & PersonaQuerySet['queries']>> {
    const personas = await this.reasonBuyerPersonas(productName, productCategory, region);
    const querySets = await this.generateQueriesForPersonas(productName, region, personas, mode);
    const queryById = new Map(querySets.map((row) => [row.id, row.queries] as const));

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
        googleMaps: queries.googleMaps,
        openWeb: queries.openWeb,
        directories: queries.directories,
      };
    });
  }

  async enrichLead(
    raw: { companyName: string; descriptionSnippet?: string; location?: string },
    profile: ProductProfile | null,
  ): Promise<EnrichmentResult> {
    if (!this.client) {
      return {
        industry: 'unknown',
        summary: 'Enrichment skipped: configure QWEN_API_KEY.',
        score: 0,
        poorFitSignals: ['qwen_not_configured'],
      };
    }

    const profileBlock = profile
      ? `Product: ${profile.productName}\nDescription: ${profile.description}\nTarget industries: ${profile.targetIndustries.join(', ')}\nTarget regions: ${profile.targetRegions.join(', ')}\nCompany size: ${profile.targetCompanySize ?? 'any'}\nFit keywords: ${profile.fitKeywords.join(', ')}`
      : 'No product profile configured; score conservatively.';

    const prompt = `You are a B2B lead analyst. Given company facts and a product profile, respond with ONLY valid JSON (no markdown) in this shape:
{"industry":"short category label","summary":"2-3 sentences","score":0-100,"poorFitSignals":["..."]}

Company name: ${raw.companyName}
Location: ${raw.location ?? 'unknown'}
Scraped context: ${raw.descriptionSnippet ?? 'none'}

Product profile:
${profileBlock}

Rules: score 0-100 for relevance to the product profile; poorFitSignals empty if none.`;

    try {
      const text = await this.generateText(prompt);
      const parsed = this.parseModelJson<EnrichmentResult>(text);
      const modelScore = Math.min(100, Math.max(0, Number(parsed.score) || 0));
      const heuristicScore = profile ? this.scoreFit(raw, profile) : 0;
      return {
        industry: String(parsed.industry ?? 'unknown'),
        summary: String(parsed.summary ?? ''),
        score: Math.max(modelScore, heuristicScore),
        poorFitSignals: Array.isArray(parsed.poorFitSignals)
          ? parsed.poorFitSignals.map(String)
          : [],
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`Qwen enrichment failed: ${message}`);
      return {
        industry: 'unknown',
        summary: 'Enrichment failed: model error.',
        score: 0,
        poorFitSignals: ['enrichment_error'],
      };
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
      const categories = Array.isArray(parsed.categories) ? parsed.categories.map(String) : [];
      const industries = Array.isArray(parsed.industries) ? parsed.industries.map(String) : [];
      const keywords = Array.isArray(parsed.keywords) ? parsed.keywords.map(String) : [];
      const queries = Array.isArray(parsed.queries) ? parsed.queries.map(String) : [];
      const description = String(parsed.description ?? '').trim();

      const normalized = {
        description:
          description || `${productName.trim()} for business teams looking to improve outcomes.`,
        categories: this.normalize(categories, 6),
        industries: this.normalize(industries, 6),
        keywords: this.normalize(keywords, 8),
        queries: this.normalize(queries, Math.max(1, maxQueries)),
      };

      if (this.detectProductFamily(productName) === 'apparel' && !this.hasApparelSignal([description, ...normalized.categories, ...normalized.industries, ...normalized.keywords, ...normalized.queries])) {
        return this.keywordFallback(productName, maxQueries, preferredRegion);
      }

      if (this.detectProductFamily(productName) === 'apparel' && this.hasSoftwareFinanceSignal([...normalized.categories, ...normalized.industries, ...normalized.keywords])) {
        return this.keywordFallback(productName, maxQueries, preferredRegion);
      }

      if (normalized.industries.length === 0 || normalized.queries.length === 0) {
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
      this.logger.error(`Qwen targeting generation failed: ${message}`);
      return this.keywordFallback(productName, maxQueries, preferredRegion);
    }
  }

  async suggestProspectDomains(query: string, maxDomains = 6): Promise<string[]> {
    const embedded = (query.match(/\b[a-z0-9-]+\.(?:com|io|ai|co|net|org|ca)\b/gi) ?? []).map(
      String,
    );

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
        Array.isArray(parsed.domains) ? parsed.domains.map((d) => String(d).toLowerCase()) : [],
        maxDomains,
      ).filter((d) => /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(d));

      const out = Array.from(new Set([...embedded, ...normalized])).slice(0, maxDomains);
      return out;
    } catch {
      return Array.from(new Set(embedded)).slice(0, maxDomains);
    }
  }
}
