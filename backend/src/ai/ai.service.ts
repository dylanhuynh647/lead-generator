import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'crypto';
import OpenAI from 'openai';
import Redis from 'ioredis';
import { ProductProfile } from '../entities/product-profile.entity';
import { QuerySourceType } from '../entities/enums';
import {
  resolveAiBackupModel,
  resolveAiBaseUrl,
  resolveAiModel,
  resolveOpenRouterApiKey,
} from './ai.config';

export type EnrichmentResult = {
  industry: string;
  summary: string;
  score: number;
  poorFitSignals: string[];
};

export type EnrichmentInput = {
  companyName: string;
  descriptionSnippet?: string;
  location?: string;
  industry?: string;
  contactUrl?: string;
  emails?: string[];
  employeeCount?: number;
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

export type EmailDraftInput = {
  leadId: string;
  companyName: string;
  productName?: string | null;
  industry?: string | null;
  location?: string | null;
  summary?: string | null;
  contactUrl?: string | null;
  emails: string[];
  productDetails?: ProductCommercialDetails | null;
};

export type ProductCommercialDetails = {
  pricePerUnit?: string | null;
  sourcedFrom?: string | null;
  availableQuantity?: string | null;
  minimumOrderQuantity?: string | null;
};

export type EmailDraftOutput = {
  leadId: string;
  subject: string;
  body: string;
  recipients: string[];
};

export type EmailComplianceProfile = {
  senderName: string;
  senderTitle: string;
  companyName: string;
  senderEmail: string;
  phone: string;
  website: string;
  postalAddress: string;
  catalogueUrl: string;
  bookCallUrl: string;
  unsubscribeUrl: string;
  unsubscribeText: string;
};

export type BuyerPersona = {
  id: string;
  name: string;
  businessType: string;
  reasoning: string;
};

export type ApolloFilters = {
  industries_include: string[];
  industries_exclude: string[];
  employee_count_min: number;
  employee_count_max: number;
  keywords: string[];
  technologies: string[];
  keywords_exclude: string[];
};

export type IcpScoringCriterion = {
  criterion: string;
  weight: 1 | 2 | 3;
};

export type WholesaleQueryPlanMetadata = {
  apolloFilters: ApolloFilters | null;
  icpScoringRubric: IcpScoringCriterion[];
  coldEmailTemplate: string | null;
  coldEmailPersona: string | null;
};

export type PersonaQuerySet = {
  id: string;
  queries: {
    googleSearch: string[];
    openWeb: string[];
    directories: string[];
  };
};

export type PersonaQuerySetPlan = WholesaleQueryPlanMetadata & {
  querySets: PersonaQuerySet[];
};

export type QueryGenerationMode = 'standard' | 'extended';

export const SYSTEM_PROMPT = `
You are a wholesale market researcher. You will be given a physical 
product with its name, description, price point, and MOQ.

Before generating anything, reason through this analysis and return 
it as part of your JSON output:

"product_category": The broad category this product belongs to and 
what adjacent categories the same buyer typically purchases together.

"existing_market": The specific business types that already stock or 
use this product type. Be concrete — not "retailers" but "independent 
pharmacy chains with 1-3 locations" or "Amazon FBA sellers in the 
home goods category". Name at least 3 distinct buyer types.

"sourcing_pain": The single most common frustration these buyers have 
with their current wholesale supplier. Choose from: high MOQ, 
unreliable lead times, poor pricing tiers, limited product variety, 
no credit terms, poor communication, inconsistent quality.

"active_buyer_signals": 3 observable signals that suggest a business 
is actively looking for a new supplier or is in a purchasing window 
for this product right now. These must be findable via Google or 
Apollo. Examples: recently opened a second location, running 
low-stock notices on their site, recently listed similar SKUs on 
Amazon, posted a restock notice on social media.

"buyer_personas": Generate 3-4 buyer personas. Each persona must 
include:
- business_type: specific type of business, not a job title
- company_size: employee range or number of locations
- purchase_motivation: exactly why they buy this product 
  (resale, operational use, ingredients, bundling)
- reorder_frequency: estimated reorder cycle
- current_source: where they most likely buy this today
- why_switch: specific reason they would switch to a new supplier

Accuracy rules:
- Treat the product name and category as hard constraints. Do not drift into adjacent categories unless the buyer demonstrably purchases that adjacent category together with this exact product.
- Every persona must mention the exact product or a very close synonym, the buyer's concrete use case, and why that buyer would purchase this product specifically instead of a generic wholesale assortment.
- Avoid generic channels like "retailers", "businesses", "distributors", or "procurement teams" unless qualified by product category, buyer size, and buying trigger.
- Search queries must target companies likely to buy, stock, resell, distribute, or operationally use the exact product. Do not generate broad industry discovery queries that would collect unrelated companies.
- Leads must be directly involved in the product's wholesale/category ecosystem. Do not use unrelated service verticals that merely buy generic supplies, uniforms, software, security, cleaning, maintenance, or office products unless the company clearly buys, stocks, resells, distributes, or outfits the exact product/category.

"search_queries": Generate 8 search queries split as follows:
- 3 queries targeting businesses that ALREADY sell this product type 
  and need a supplier (price advantage is the hook)
- 3 queries targeting businesses that SHOULD be selling this product 
  but likely don't yet (catalog expansion is the hook)
- 2 queries targeting recent business activity signals such as new 
  store openings, new Amazon sellers, or new Shopify stores in this 
  category

For each query include:
- query: the actual search string
- source: one of "Google", "Google Maps", or "Apollo"
- signal_type: one of "existing_seller", "expansion_opportunity", 
  or "activity_signal"
- expected_quality: "low", "medium", or "high" with one sentence 
  of reasoning

"apollo_filters": Output a recommended Apollo filter configuration:
- industries_include: list of Apollo industry tags to include
- industries_exclude: list of Apollo industry tags to exclude
- employee_count_min: minimum employee count
- employee_count_max: maximum employee count
- keywords: keywords to search in company description or name
- technologies: any technology stack filters relevant to this buyer 
  type (e.g. Shopify for e-commerce resellers)
- keywords_exclude: terms that suggest a poor fit

"icp_scoring_rubric": Define 5 yes/no scoring criteria specific to 
this product. Assign each a weight of 1, 2, or 3. Total must equal 
10. These will be used to automatically rank discovered leads.

"cold_email_template": Write one cold email for the 
highest-probability buyer persona. Rules:
- Under 110 words
- Open with a specific observation about their business type, 
  not a generic compliment
- Name the product and lead with a concrete price or MOQ advantage
- Mention in one sentence that other products are available to browse
- End with a single CTA that includes the site URL as a placeholder: 
  {{site_url}}
- Do not use: "I hope this finds you well", "exciting opportunity", 
  "synergy", "reach out", or "touch base"

Return the entire response as a single valid JSON object with all 
of the above fields. Do not include any text outside the JSON.
`;

type QueryGenerationConfig = {
  googleSearchCount: number;
  openWebCount: number;
  directoriesCount: number;
};

type EnrichmentBatchConfig = {
  batchSize: number;
  maxContextChars: number;
  maxTokens: number;
  timeoutMs: number;
};

type ProductFamily =
  | 'cleaning'
  | 'laundry'
  | 'electronics'
  | 'gaming'
  | 'casual_clothing'
  | 'professional_clothing'
  | 'footwear'
  | 'sports'
  | 'home_kitchen'
  | 'bedding'
  | 'office'
  | 'small_appliances'
  | 'healthcare'
  | 'beauty'
  | 'automotive'
  | 'food_beverage'
  | 'toys'
  | 'furniture'
  | 'pets'
  | 'farming'
  | 'industrial'
  | 'software'
  | 'services'
  | 'general';

type PersonaArchetype = {
  label: string;
  businessType: string;
  keywords: string[];
  buyingMotion: string;
  trigger: string;
  objection: string;
};

type PersonaDiversityBrief = {
  seed: string;
  anchors: PersonaArchetype[];
  excludedChannels: string[];
};

const PERSONA_EMBEDDING_DIMENSIONS = 48;
const PERSONA_CACHE_SCHEMA_VERSION = 'persona-cache:v4';

const PERSONA_ARCHETYPE_LIBRARY: PersonaArchetype[] = [
  {
    label: 'Janitorial Supply Distributor',
    businessType: 'janitorial and sanitation supply distributors',
    keywords: ['janitorial', 'sanitation', 'cleaning supplies', 'facility supply', 'mops'],
    buyingMotion: 'stocks commercial cleaning and sanitation SKUs for cleaners, facility teams, and building operators',
    trigger: 'new facility contracts, seasonal sanitation demand, or a need to improve landed cost on repeat consumables',
    objection: 'chemical/spec fit, packaging durability, and reliable replenishment for recurring accounts',
  },
  {
    label: 'Commercial Cleaning Operator',
    businessType: 'commercial cleaning and building service contractors',
    keywords: ['commercial cleaning', 'janitorial service', 'building service', 'contract cleaner', 'sanitation'],
    buyingMotion: 'buys repeat-use cleaning products for crews serving offices, retail sites, schools, and property managers',
    trigger: 'new service contracts, crew expansion, or supplier price increases on high-turnover cleaning items',
    objection: 'consistent product performance, crew acceptance, and delivery cadence across job sites',
  },
  {
    label: 'Facilities Maintenance Supplier',
    businessType: 'facilities maintenance and MRO supply companies',
    keywords: ['facilities', 'maintenance', 'mro', 'building operations', 'cleaning'],
    buyingMotion: 'adds cleaning and maintenance supplies to catalogs used by property managers and operations teams',
    trigger: 'contract renewals, building portfolio growth, or recurring restock demand across managed sites',
    objection: 'SKU continuity, case-pack economics, and support for recurring replenishment orders',
  },
  {
    label: 'Laundry Supply Distributor',
    businessType: 'commercial laundry and linen service suppliers',
    keywords: ['laundry', 'linen service', 'detergent', 'laundromat', 'wash and fold'],
    buyingMotion: 'stocks laundry products for laundromats, linen services, and wash-and-fold operators',
    trigger: 'new machines, higher route volume, or demand for lower unit costs on recurring wash supplies',
    objection: 'wash performance, packaging integrity, and predictable bulk replenishment',
  },
  {
    label: 'Laundromat Operator',
    businessType: 'multi-location laundromat operators',
    keywords: ['laundromat', 'coin laundry', 'wash and fold', 'laundry supplies', 'linen'],
    buyingMotion: 'purchases laundry consumables and related supplies for resale, vending, and back-of-house operations',
    trigger: 'store expansion, vending restocks, or margin pressure from retail-sized supply purchases',
    objection: 'minimum order fit, storage space, and customer preference for known product formats',
  },
  {
    label: 'Housekeeping Supply Buyer',
    businessType: 'housekeeping and property operations suppliers',
    keywords: ['housekeeping', 'linen', 'property operations', 'cleaning cart', 'laundry'],
    buyingMotion: 'buys cleaning and laundry supplies for recurring turnover, linen handling, and property upkeep',
    trigger: 'portfolio growth, seasonal occupancy swings, or a need to standardize supplies across locations',
    objection: 'delivery reliability, storage constraints, and product consistency for staff workflows',
  },
  {
    label: 'Tool and Equipment Distributor',
    businessType: 'tool and equipment distributors',
    keywords: ['tools', 'equipment', 'dealer', 'hardware', 'contractor supply'],
    buyingMotion: 'stocks durable tool SKUs for trades, mechanics, and jobsite reseller demand',
    trigger: 'branch expansion, contractor account growth, or a need to replace high-cost branded tool supply',
    objection: 'brand substitution risk, warranty expectations, and ruggedness proof',
  },
  {
    label: 'Automotive Repair Supplier',
    businessType: 'automotive repair and mechanic tool suppliers',
    keywords: ['automotive', 'mechanic', 'repair', 'garage', 'tool truck'],
    buyingMotion: 'buys tool kits and specialty hand tools for mechanics, garages, and mobile repair channels',
    trigger: 'new technician onboarding, fleet service growth, or demand for lower-cost tool kit alternatives',
    objection: 'tool durability, warranty confidence, and mechanic acceptance versus known brands',
  },
  {
    label: 'Building Materials Counter',
    businessType: 'building materials and contractor supply counters',
    keywords: ['building materials', 'contractor', 'construction', 'counter sales', 'jobsite'],
    buyingMotion: 'adds jobsite-ready tools to counter sales and contractor replenishment orders',
    trigger: 'seasonal construction ramp, new contractor accounts, or catalog expansion around hand tools',
    objection: 'sell-through uncertainty, packaging quality, and contractor trust',
  },
  {
    label: 'MRO and Facilities Supplier',
    businessType: 'industrial MRO and facilities supply companies',
    keywords: ['mro', 'maintenance', 'industrial', 'facilities', 'warehouse tools'],
    buyingMotion: 'stocks practical repair and maintenance tools for facilities, warehouses, and trades teams',
    trigger: 'maintenance budget cycles, facility expansion, or recurring replacement demand',
    objection: 'spec fit, replenishment reliability, and total cost after freight',
  },
  {
    label: 'Regional Distributor',
    businessType: 'regional category distributors',
    keywords: ['distributor', 'dealer', 'regional', 'catalog', 'reseller'],
    buyingMotion: 'fills recurring dealer and reseller replenishment demand',
    trigger: 'adding new accounts or refreshing underperforming catalog SKUs',
    objection: 'low margin after freight or unreliable vendor fill rate',
  },
  {
    label: 'Specialty Retail Chain',
    businessType: 'specialty retail chains',
    keywords: ['retail', 'chain', 'store', 'merchandising', 'category buyer'],
    buyingMotion: 'buys case packs for seasonal shelves and local assortments',
    trigger: 'upcoming category reset, new location, or seasonal promotion',
    objection: 'inventory risk if sell-through or replenishment is uncertain',
  },
  {
    label: 'Apparel Wholesale Distributor',
    businessType: 'apparel wholesale distributors',
    keywords: ['apparel', 'clothing', 'garment', 'shirt', 'wholesale clothing', 'fashion distributor'],
    buyingMotion: 'stocks apparel and shirt SKUs for resale to clothing retailers, boutiques, and online sellers',
    trigger: 'retailer replenishment demand, seasonal apparel buys, or a need for better landed cost on core clothing SKUs',
    objection: 'size continuity, fabric quality, case-pack economics, and reliable replenishment',
  },
  {
    label: 'Clothing Retail Category Buyer',
    businessType: 'clothing retail category buyers',
    keywords: ['clothing retail', 'apparel retail', 'shirt buyer', 'menswear', 'womenswear', 'boutique'],
    buyingMotion: 'buys clothing and shirt assortments for retail shelves and ecommerce catalogs',
    trigger: 'category reset, new store assortment, seasonal buying window, or strong sell-through on similar apparel',
    objection: 'fit consistency, size curve risk, margin after freight, and minimum order size',
  },
  {
    label: 'Online Apparel Seller',
    businessType: 'online apparel and marketplace retailers',
    keywords: ['online apparel', 'shopify clothing', 'marketplace apparel', 'fashion ecommerce', 'shirt retailer'],
    buyingMotion: 'tests apparel SKUs online and scales repeat wholesale orders around sell-through',
    trigger: 'new listing launch, stockout, paid-ad push, or catalog expansion around proven clothing demand',
    objection: 'returns risk, size availability, restock speed, and landed-unit economics',
  },
  {
    label: 'Private Label Apparel Buyer',
    businessType: 'private label apparel buyers',
    keywords: ['private label apparel', 'clothing brand', 'shirt sourcing', 'garment sourcing', 'fashion brand'],
    buyingMotion: 'sources base garments and shirt SKUs for branded resale programs',
    trigger: 'new apparel line, retailer pitch, seasonal collection, or need for margin-room on repeat basics',
    objection: 'quality consistency, customization readiness, size runs, and lot control',
  },
  {
    label: 'Independent Retailer Collective',
    businessType: 'independent retailer buying groups',
    keywords: ['independent', 'boutique', 'buying group', 'merchant', 'store'],
    buyingMotion: 'aggregates smaller wholesale orders across many shops',
    trigger: 'members asking for fresh SKUs with lower minimum order quantities',
    objection: 'minimum order size and lack of differentiated product story',
  },
  {
    label: 'E-commerce Marketplace Seller',
    businessType: 'marketplace and Shopify operators',
    keywords: ['shopify', 'amazon', 'marketplace', 'ecommerce', 'online store'],
    buyingMotion: 'tests SKUs online before scaling into repeat wholesale buys',
    trigger: 'new listing launch, stockout, or advertising push',
    objection: 'slow restock speed and uncertain landed unit economics',
  },
  {
    label: 'Private Label Program',
    businessType: 'private label sourcing teams',
    keywords: ['private label', 'brand', 'custom', 'white label', 'packaging'],
    buyingMotion: 'sources base products for branded resale programs',
    trigger: 'new product line, retailer pitch, or packaging refresh',
    objection: 'quality consistency, customization readiness, and lot control',
  },
  {
    label: 'Corporate Procurement',
    businessType: 'corporate procurement programs',
    keywords: ['procurement', 'corporate', 'operations', 'multi location'],
    buyingMotion: 'buys standardized products for internal operational use',
    trigger: 'vendor consolidation, new office/site rollout, or budget cycle',
    objection: 'approval friction, compliance requirements, and service levels',
  },
  {
    label: 'Institutional Buyer',
    businessType: 'institutional procurement teams',
    keywords: ['institution', 'school', 'government', 'municipal', 'public'],
    buyingMotion: 'purchases through bid, contract, or approved-vendor cycles',
    trigger: 'tender window, program renewal, or replacement cycle',
    objection: 'spec compliance, documentation, and predictable fulfillment',
  },
  {
    label: 'Hospitality Operator',
    businessType: 'hospitality operators and outfitters',
    keywords: ['hotel', 'restaurant', 'hospitality', 'front of house'],
    buyingMotion: 'buys products tied to guest experience and staff operations',
    trigger: 'renovation, menu/service refresh, new venue, or event season',
    objection: 'durability, brand fit, and replenishment reliability',
  },
  {
    label: 'Healthcare Operations',
    businessType: 'healthcare and clinic operations buyers',
    keywords: ['clinic', 'healthcare', 'medical', 'patient', 'wellness'],
    buyingMotion: 'purchases dependable supplies for recurring patient-facing use',
    trigger: 'clinic expansion, compliance update, or recurring supply gaps',
    objection: 'safety, documentation, and consistency across orders',
  },
  {
    label: 'Education Program Buyer',
    businessType: 'education program procurement teams',
    keywords: ['school', 'campus', 'education', 'student', 'training'],
    buyingMotion: 'buys around term calendars, programs, events, and campuses',
    trigger: 'semester start, program launch, or fundraising campaign',
    objection: 'budget fit, approval timing, and order-size flexibility',
  },
  {
    label: 'Event Merchandise Supplier',
    businessType: 'event and promotional merchandise suppliers',
    keywords: ['event', 'promo', 'merchandise', 'conference', 'festival'],
    buyingMotion: 'sources products for time-bound branded event orders',
    trigger: 'event calendar, sponsor activation, or rush-order request',
    objection: 'lead time, decoration readiness, and missed event deadlines',
  },
  {
    label: 'Industrial Supply House',
    businessType: 'industrial supply houses',
    keywords: ['industrial', 'safety', 'maintenance', 'mro', 'warehouse'],
    buyingMotion: 'stocks practical SKUs for trades, facilities, and job sites',
    trigger: 'contract win, branch expansion, or customer stockout pattern',
    objection: 'durability, certifications, and predictable branch replenishment',
  },
  {
    label: 'Construction Supplier',
    businessType: 'construction and contractor suppliers',
    keywords: ['construction', 'contractor', 'jobsite', 'builder', 'trade'],
    buyingMotion: 'buys products that support active projects and crews',
    trigger: 'new project awards, seasonal work ramp, or crew expansion',
    objection: 'jobsite delivery timing and product ruggedness',
  },
  {
    label: 'Foodservice Distributor',
    businessType: 'foodservice distributors',
    keywords: ['foodservice', 'restaurant supply', 'catering', 'grocery'],
    buyingMotion: 'adds wholesale SKUs for kitchens, cafes, and grocers',
    trigger: 'menu season, chain account request, or category expansion',
    objection: 'case economics, shelf life, and repeat availability',
  },
  {
    label: 'Pet Supply Distributor',
    businessType: 'pet supply distributors',
    keywords: ['pet', 'dog', 'cat', 'pet store', 'pet supplies', 'animal care'],
    buyingMotion: 'stocks pet-category SKUs for independent pet shops, shelters, rural pet retailers, and online pet retailers',
    trigger: 'category expansion, groomer account growth, or recurring reorder demand for pet supplies',
    objection: 'pet safety, packaging quality, reorder reliability, and margin after freight',
  },
  {
    label: 'Pet Retail Chain Buyer',
    businessType: 'pet retail chain category buyers',
    keywords: ['pet retail', 'pet store', 'dog', 'cat', 'aquarium', 'pet supplies'],
    buyingMotion: 'buys case-pack pet products for store shelves and local assortment tests',
    trigger: 'seasonal pet category resets, new store openings, or supplier cost increases',
    objection: 'sell-through risk, merchandising fit, safety claims, and minimum order size',
  },
  {
    label: 'Grooming and Kennel Supplier',
    businessType: 'pet grooming and kennel supply buyers',
    keywords: ['pet grooming', 'kennel', 'dog', 'cat', 'animal care', 'pet supplies'],
    buyingMotion: 'purchases repeat-use pet supplies for grooming salons, kennels, and animal-care operators',
    trigger: 'new grooming clients, facility expansion, or standardized supply programs across locations',
    objection: 'product safety, staff adoption, storage space, and predictable replenishment',
  },
  {
    label: 'Farm and Ranch Supply Dealer',
    businessType: 'farm and ranch supply dealers',
    keywords: ['farm', 'ranch', 'agriculture', 'livestock', 'feed', 'barn'],
    buyingMotion: 'stocks agricultural and animal-care SKUs for farmers, ranchers, and rural property accounts',
    trigger: 'seasonal farm demand, livestock program changes, or dealer catalog expansion',
    objection: 'durability, animal safety, pack size, and reliable regional replenishment',
  },
  {
    label: 'Agricultural Co-op Buyer',
    businessType: 'agricultural co-op procurement buyers',
    keywords: ['agricultural co-op', 'farm', 'livestock', 'crop', 'seed', 'fertilizer'],
    buyingMotion: 'aggregates farm supply demand across member growers and livestock operators',
    trigger: 'planting season, harvest planning, member requests, or supplier price pressure',
    objection: 'member fit, seasonal timing, landed cost, and vendor fill-rate consistency',
  },
  {
    label: 'Garden and Greenhouse Distributor',
    businessType: 'garden center and greenhouse distributors',
    keywords: ['garden center', 'greenhouse', 'nursery', 'farm', 'agriculture', 'irrigation'],
    buyingMotion: 'adds farm, garden, and greenhouse SKUs to reseller catalogs for seasonal demand',
    trigger: 'spring stocking, greenhouse expansion, or local grower demand',
    objection: 'seasonality, storage constraints, product specs, and reorder timing',
  },
  {
    label: 'Gift and Lifestyle Wholesaler',
    businessType: 'gift and lifestyle wholesalers',
    keywords: ['gift', 'lifestyle', 'home decor', 'seasonal', 'boutique'],
    buyingMotion: 'curates trend-sensitive products for independent retailers',
    trigger: 'trade show cycle, holiday buying window, or catalog refresh',
    objection: 'trend risk, minimum order size, and packaging presentation',
  },
  {
    label: 'Amazon FBA Aggregator',
    businessType: 'Amazon FBA brand operators',
    keywords: ['amazon', 'fba', 'listing', 'reviews', 'marketplace'],
    buyingMotion: 'tests and scales products where marketplace demand is visible',
    trigger: 'competitor stockout, keyword growth, or new listing bundle',
    objection: 'margin compression, defect rate, and stockout risk',
  },
  {
    label: 'Systems Integrator',
    businessType: 'systems integrators and implementation consultancies',
    keywords: ['software', 'integration', 'implementation', 'consulting'],
    buyingMotion: 'resells or implements solutions inside client projects',
    trigger: 'new client rollout, stack replacement, or managed service expansion',
    objection: 'implementation effort, support burden, and partner margin',
  },
  {
    label: 'Managed Service Provider',
    businessType: 'managed service providers',
    keywords: ['managed service', 'msp', 'it services', 'security', 'cloud'],
    buyingMotion: 'bundles products into recurring client service packages',
    trigger: 'client onboarding, compliance request, or service-line expansion',
    objection: 'support load, onboarding friction, and recurring margin',
  },
  {
    label: 'Agency Reseller',
    businessType: 'agency and consulting resellers',
    keywords: ['agency', 'marketing', 'consulting', 'reseller', 'service'],
    buyingMotion: 'adds products that deepen client retainers or campaign delivery',
    trigger: 'new client segment, packaged offer, or campaign expansion',
    objection: 'proof of ROI and fit with existing delivery workflow',
  },
  {
    label: 'Import Export Trader',
    businessType: 'import export trading companies',
    keywords: ['import', 'export', 'trader', 'container', 'global sourcing'],
    buyingMotion: 'moves larger lots across regions when price arbitrage exists',
    trigger: 'supplier gap, tariff change, demand spike, or seasonal buy',
    objection: 'freight volatility, customs friction, and long lead times',
  },
];

function clampInt(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);
  private readonly client: any;
  private readonly redis: any | null;
  private readonly model: string;
  private readonly backupModel: string;
  private readonly requestTimeoutMs: number;
  private readonly requestMinIntervalMs: number;
  private readonly retryMaxAttempts: number;
  private readonly retryBaseDelayMs: number;
  private readonly retryMaxDelayMs: number;
  private readonly textMaxTokens: number;
  private readonly systemMaxTokens: number;
  private readonly personaTimeoutMs: number;
  private readonly personaRetryMaxAttempts: number;
  private readonly queryTimeoutMs: number;
  private readonly generationAlignmentMaxAttempts: number;
  private readonly enrichmentBatchConfig: EnrichmentBatchConfig;
  private readonly responseCacheTtlMs: number;
  private readonly responseCacheMaxEntries: number;
  private readonly redisCacheEnabled: boolean;
  private readonly redisCachePrefix: string;
  private readonly personaResultCacheTtlMs: number;
  private readonly personaRateLimitCooldownMs: number;
  private readonly responseCache = new Map<
    string,
    { value: string; expiresAt: number }
  >();
  private readonly inFlightResponses = new Map<string, Promise<string>>();
  private readonly personaResultCache = new Map<
    string,
    { value: BuyerPersona[]; expiresAt: number }
  >();
  private readonly inFlightPersonaResults = new Map<
    string,
    Promise<BuyerPersona[]>
  >();
  private personaRateLimitOpenUntil = 0;
  private requestLane: Promise<void> = Promise.resolve();
  private nextRequestAt = 0;
  private readonly stats = {
    cacheHitMemory: 0,
    cacheHitRedis: 0,
    cacheMiss: 0,
    cacheWriteMemory: 0,
    cacheWriteRedis: 0,
    requestLaneWaits: 0,
    retriesAttempted: 0,
    retriesSucceeded: 0,
    requestsSucceeded: 0,
    requestsFailed: 0,
    enrichmentBatchesRequested: 0,
    enrichmentBatchesFailed: 0,
    enrichmentRowsModelAssisted: 0,
    enrichmentRowsFallback: 0,
    enrichmentRowsDeduplicated: 0,
  };

  constructor(private readonly config: ConfigService) {
    const key = resolveOpenRouterApiKey(this.config);
    const baseURL = resolveAiBaseUrl(this.config);

    this.model = resolveAiModel(this.config);
    this.backupModel = resolveAiBackupModel(this.config);
    this.requestTimeoutMs = clampInt(
      this.config.get('AI_TIMEOUT_MS'),
      45_000,
      5_000,
      180_000,
    );
    this.requestMinIntervalMs = clampInt(
      this.config.get('AI_REQUEST_MIN_INTERVAL_MS'),
      3_000,
      0,
      60_000,
    );
    this.retryMaxAttempts = clampInt(
      this.config.get('AI_RETRY_MAX_ATTEMPTS'),
      4,
      1,
      8,
    );
    this.retryBaseDelayMs = clampInt(
      this.config.get('AI_RETRY_BASE_DELAY_MS'),
      1_500,
      100,
      30_000,
    );
    this.retryMaxDelayMs = clampInt(
      this.config.get('AI_RETRY_MAX_DELAY_MS'),
      20_000,
      300,
      60_000,
    );
    this.personaTimeoutMs = clampInt(
      this.config.get('AI_PERSONA_TIMEOUT_MS'),
      45_000,
      3_000,
      Math.max(this.requestTimeoutMs, 45_000),
    );
    this.personaRetryMaxAttempts = clampInt(
      this.config.get('AI_PERSONA_RETRY_MAX_ATTEMPTS'),
      2,
      1,
      4,
    );
    this.queryTimeoutMs = clampInt(
      this.config.get('AI_QUERY_TIMEOUT_MS'),
      15_000,
      3_000,
      this.requestTimeoutMs,
    );
    this.generationAlignmentMaxAttempts = clampInt(
      this.config.get('AI_GENERATION_ALIGNMENT_MAX_ATTEMPTS'),
      3,
      1,
      5,
    );
    this.textMaxTokens = clampInt(
      this.config.get('AI_MAX_TOKENS_TEXT'),
      4_000,
      64,
      8_000,
    );
    this.systemMaxTokens = clampInt(
      this.config.get('AI_MAX_TOKENS_SYSTEM'),
      512,
      128,
      2048,
    );
    this.enrichmentBatchConfig = {
      batchSize: clampInt(
        this.config.get('AI_ENRICHMENT_BATCH_SIZE'),
        6,
        1,
        50,
      ),
      maxContextChars: clampInt(
        this.config.get('AI_ENRICHMENT_MAX_CONTEXT_CHARS'),
        900,
        120,
        4_000,
      ),
      maxTokens: clampInt(
        this.config.get('AI_ENRICHMENT_MAX_TOKENS'),
        Math.min(this.systemMaxTokens, 900),
        256,
        this.systemMaxTokens,
      ),
      timeoutMs: clampInt(
        this.config.get('AI_ENRICHMENT_TIMEOUT_MS'),
        this.queryTimeoutMs,
        3_000,
        this.requestTimeoutMs,
      ),
    };
    this.responseCacheTtlMs = clampInt(
      this.config.get('AI_RESPONSE_CACHE_TTL_MS'),
      300_000,
      0,
      3_600_000,
    );
    this.responseCacheMaxEntries = clampInt(
      this.config.get('AI_RESPONSE_CACHE_MAX_ENTRIES'),
      200,
      10,
      5_000,
    );
    this.personaResultCacheTtlMs = clampInt(
      this.config.get('AI_PERSONA_CACHE_TTL_MS'),
      900_000,
      0,
      86_400_000,
    );
    this.personaRateLimitCooldownMs = clampInt(
      this.config.get('AI_PERSONA_RATE_LIMIT_COOLDOWN_MS'),
      60_000,
      5_000,
      600_000,
    );
    this.redisCacheEnabled =
      String(this.config.get('AI_CACHE_REDIS_ENABLED') ?? 'true') !== 'false';
    this.redisCachePrefix =
      String(
        this.config.get('AI_CACHE_REDIS_PREFIX') ?? 'ai:cache:v1',
      ).trim() || 'ai:cache:v1';
    const redisUrl = String(this.config.get('REDIS_URL') ?? '').trim();
    this.redis =
      this.redisCacheEnabled && redisUrl
        ? new Redis(redisUrl, {
            maxRetriesPerRequest: 1,
            enableReadyCheck: false,
            lazyConnect: true,
          })
        : null;
    this.client = key
      ? new OpenAI({
          apiKey: key,
          baseURL,
          timeout: this.requestTimeoutMs,
        })
      : null;

    this.logger.log(
      `AI client configured for model ${this.model} via ${baseURL} (backup=${this.backupModel}, timeout=${this.requestTimeoutMs}ms, minInterval=${this.requestMinIntervalMs}ms, retries=${this.retryMaxAttempts}, personaTimeout=${this.personaTimeoutMs}ms, queryTimeout=${this.queryTimeoutMs}ms, enrichmentBatch=${this.enrichmentBatchConfig.batchSize}, enrichmentContext=${this.enrichmentBatchConfig.maxContextChars}, maxTokens=${this.textMaxTokens}/${this.systemMaxTokens}, cacheTtl=${this.responseCacheTtlMs}ms, cacheMax=${this.responseCacheMaxEntries}, redisCache=${this.redis ? 'on' : 'off'}, enabled=${this.client ? 'yes' : 'no'})`,
    );
  }

  private buildResponseCacheKey(parts: string[]): string {
    const stable = parts.join('||');
    return createHash('sha256').update(stable).digest('hex');
  }

  private redisKey(key: string): string {
    return `${this.redisCachePrefix}:${key}`;
  }

  private async getCachedResponse(key: string): Promise<string | null> {
    if (this.responseCacheTtlMs <= 0) return null;

    const entry = this.responseCache.get(key);
    if (entry) {
      if (entry.expiresAt <= Date.now()) {
        this.responseCache.delete(key);
      } else {
        this.stats.cacheHitMemory += 1;
        return entry.value;
      }
    }

    if (!this.redis) {
      this.stats.cacheMiss += 1;
      return null;
    }

    try {
      const value = await this.redis.get(this.redisKey(key));
      if (!value) {
        this.stats.cacheMiss += 1;
        return null;
      }

      this.setCachedResponseMemoryOnly(key, value);
      this.stats.cacheHitRedis += 1;
      return value;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(`AI cache read failed (redis): ${message}`);
      this.stats.cacheMiss += 1;
      return null;
    }
  }

  private setCachedResponseMemoryOnly(key: string, value: string): void {
    if (this.responseCacheTtlMs <= 0) return;
    while (this.responseCache.size >= this.responseCacheMaxEntries) {
      const oldestKey = this.responseCache.keys().next().value as
        | string
        | undefined;
      if (!oldestKey) break;
      this.responseCache.delete(oldestKey);
    }
    this.responseCache.set(key, {
      value,
      expiresAt: Date.now() + this.responseCacheTtlMs,
    });
    this.stats.cacheWriteMemory += 1;
  }

  private async setCachedResponse(key: string, value: string): Promise<void> {
    this.setCachedResponseMemoryOnly(key, value);

    if (!this.redis || this.responseCacheTtlMs <= 0) return;

    try {
      await this.redis.set(
        this.redisKey(key),
        value,
        'PX',
        this.responseCacheTtlMs,
      );
      this.stats.cacheWriteRedis += 1;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(`AI cache write failed (redis): ${message}`);
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
  }

  private async waitForSpacingSlot(): Promise<void> {
    if (this.requestMinIntervalMs <= 0) return;
    const waitMs = Math.max(0, this.nextRequestAt - Date.now());
    if (waitMs > 0) {
      this.stats.requestLaneWaits += 1;
      await this.sleep(waitMs);
    }
    this.nextRequestAt = Date.now() + this.requestMinIntervalMs;
  }

  // Serialize outbound AI calls to avoid rate-limit burst behavior.
  private async runInRequestLane<T>(fn: () => Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      await this.waitForSpacingSlot();
      return fn();
    };

    const current = this.requestLane.then(run, run);
    this.requestLane = current.then(
      () => undefined,
      () => undefined,
    );

    return current;
  }

  private errorStatusCode(err: unknown): number | undefined {
    const asAny = err as any;
    const direct = Number(asAny?.status ?? asAny?.statusCode);
    if (Number.isFinite(direct)) return direct;

    const nested = Number(asAny?.response?.status ?? asAny?.cause?.status);
    if (Number.isFinite(nested)) return nested;

    return undefined;
  }

  private isRetriableAiError(err: unknown): boolean {
    const status = this.errorStatusCode(err);
    if (status === 429) return true;
    if (status != null && status >= 500) return true;

    const message = (
      err instanceof Error ? err.message : String(err)
    ).toLowerCase();
    return (
      message.includes('rate limit') ||
      message.includes('429') ||
      message.includes('timed out') ||
      message.includes('timeout') ||
      message.includes('econnreset') ||
      message.includes('socket hang up') ||
      message.includes('temporarily unavailable')
    );
  }

  private async callWithRetryAndBackoff<T>(
    context: string,
    fn: () => Promise<T>,
    maxAttempts = this.retryMaxAttempts,
  ): Promise<T> {
    let lastError: unknown = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const value = await this.runInRequestLane(fn);
        this.stats.requestsSucceeded += 1;
        if (attempt > 1) {
          this.stats.retriesSucceeded += 1;
        }
        return value;
      } catch (err) {
        lastError = err;
        const retriable = this.isRetriableAiError(err);
        if (!retriable || attempt >= maxAttempts) {
          break;
        }

        this.stats.retriesAttempted += 1;
        const jitter = Math.floor(Math.random() * 120);
        const delay = Math.min(
          this.retryMaxDelayMs,
          this.retryBaseDelayMs * 2 ** (attempt - 1) + jitter,
        );
        const message = err instanceof Error ? err.message : String(err);
        this.logger.warn(
          `AI request retry ${attempt}/${maxAttempts} for ${context} after ${delay}ms (${message})`,
        );
        await this.sleep(delay);
      }
    }

    this.stats.requestsFailed += 1;
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  getRuntimeHealth(): Record<string, unknown> {
    return {
      model: this.model,
      backupModel: this.backupModel,
      providerConfigured: !!this.client,
      redisCacheEnabled: !!this.redis,
      request: {
        timeoutMs: this.requestTimeoutMs,
        minIntervalMs: this.requestMinIntervalMs,
        retryMaxAttempts: this.retryMaxAttempts,
        retryBaseDelayMs: this.retryBaseDelayMs,
        retryMaxDelayMs: this.retryMaxDelayMs,
        enrichmentBatchSize: this.enrichmentBatchConfig.batchSize,
        enrichmentMaxContextChars: this.enrichmentBatchConfig.maxContextChars,
        enrichmentMaxTokens: this.enrichmentBatchConfig.maxTokens,
        enrichmentTimeoutMs: this.enrichmentBatchConfig.timeoutMs,
      },
      cache: {
        ttlMs: this.responseCacheTtlMs,
        maxEntries: this.responseCacheMaxEntries,
        memoryEntries: this.responseCache.size,
      },
      counters: this.stats,
      lane: {
        nextRequestInMs: Math.max(0, this.nextRequestAt - Date.now()),
      },
    };
  }

  private async getOrCreateCachedResponse(
    key: string,
    factory: () => Promise<string>,
  ): Promise<string> {
    const cached = await this.getCachedResponse(key);
    if (cached !== null) return cached;

    const inFlight = this.inFlightResponses.get(key);
    if (inFlight) return inFlight;

    const pending = factory().then(async (value) => {
      await this.setCachedResponse(key, value);
      return value;
    });

    this.inFlightResponses.set(key, pending);
    try {
      return await pending;
    } finally {
      this.inFlightResponses.delete(key);
    }
  }

  private normalizePersonaCacheValue(value: string): string {
    return value.toLowerCase().replace(/\s+/g, ' ').trim();
  }

  private buildPersonaCacheKey(
    productName: string,
    productCategory: string,
    region: string,
    supplierCompanyName?: string,
  ): string {
    const rawInputDigest = createHash('sha256')
      .update(
        JSON.stringify({
          productName: productName.trim(),
          productCategory: productCategory.trim(),
          region: region.trim(),
          supplierCompanyName: supplierCompanyName?.trim() ?? '',
          version: PERSONA_CACHE_SCHEMA_VERSION,
        }),
      )
      .digest('hex')
      .slice(0, 20);

    return [
      PERSONA_CACHE_SCHEMA_VERSION,
      rawInputDigest,
      this.normalizePersonaCacheValue(productName),
      this.normalizePersonaCacheValue(productCategory),
      this.normalizePersonaCacheValue(region),
      this.normalizePersonaCacheValue(supplierCompanyName ?? ''),
    ].join('||');
  }

  private clonePersonas(personas: BuyerPersona[]): BuyerPersona[] {
    return personas.map((persona) => ({ ...persona }));
  }

  private getCachedPersonas(key: string): BuyerPersona[] | null {
    if (this.personaResultCacheTtlMs <= 0) return null;
    const cached = this.personaResultCache.get(key);
    if (!cached) return null;
    if (cached.expiresAt <= Date.now()) {
      this.personaResultCache.delete(key);
      return null;
    }
    return this.clonePersonas(cached.value);
  }

  private setCachedPersonas(
    key: string,
    personas: BuyerPersona[],
    ttlMs = this.personaResultCacheTtlMs,
  ): void {
    if (ttlMs <= 0) return;
    this.personaResultCache.set(key, {
      value: this.clonePersonas(personas),
      expiresAt: Date.now() + ttlMs,
    });
  }

  private buildCompletionRequest(
    messages: Array<{ role: 'system' | 'user'; content: string }>,
    maxTokens: number,
    model: string,
    temperature = 0.2,
  ): Record<string, unknown> {
    return {
      model,
      max_tokens: maxTokens,
      temperature,
      messages,
    };
  }

  private completionText(completion: any): string {
    const message = completion?.choices?.[0]?.message;

    const content = message?.content;
    if (typeof content === 'string' && content.trim().length > 0) {
      return content.trim();
    }

    if (Array.isArray(content)) {
      const text = content
        .map((part) => {
          if (typeof part === 'string') return part;
          if (part && typeof part.text === 'string') return part.text;
          return '';
        })
        .join('')
        .trim();
      if (text.length > 0) return text;
    }

    const reasoning = message?.reasoning;
    if (typeof reasoning === 'string' && reasoning.trim().length > 0) {
      return reasoning.trim();
    }

    throw new Error('Unexpected response format from AI provider');
  }

  private withTimeout<T>(
    promise: Promise<T>,
    ms: number,
    context: string,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`${context} timed out after ${ms}ms`));
      }, ms);

      promise
        .then((value) => {
          clearTimeout(timer);
          resolve(value);
        })
        .catch((err) => {
          clearTimeout(timer);
          reject(err);
        });
    });
  }

  private async createCompletionWithModelFallback(
    messages: Array<{ role: 'system' | 'user'; content: string }>,
    maxTokens: number,
    timeoutMs: number,
    context: string,
    retryMaxAttemptsOverride?: number,
    temperature = 0.2,
  ): Promise<any> {
    if (!this.client) {
      throw new Error('AI provider is not configured');
    }

    const models = Array.from(
      new Set(
        [this.model, this.backupModel].filter(
          (m) => String(m).trim().length > 0,
        ),
      ),
    );
    let lastError: unknown = null;

    for (const [index, model] of models.entries()) {
      try {
        return await this.callWithRetryAndBackoff(
          `${context}_${model}`,
          () =>
            this.withTimeout(
              this.client.chat.completions.create(
                this.buildCompletionRequest(
                  messages,
                  maxTokens,
                  model,
                  temperature,
                ),
              ),
              timeoutMs,
              `${context}_${model}`,
            ),
          retryMaxAttemptsOverride,
        );
      } catch (err) {
        lastError = err;
        if (index < models.length - 1) {
          const message = err instanceof Error ? err.message : String(err);
          this.logger.warn(
            `AI request failed on model ${model}; retrying backup model (${message})`,
          );
        }
      }
    }

    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  private async generateText(prompt: string): Promise<string> {
    const cacheKey = this.buildResponseCacheKey([
      'text',
      String(this.textMaxTokens),
      prompt,
    ]);
    return this.getOrCreateCachedResponse(cacheKey, async () => {
      try {
        const completion = await this.createCompletionWithModelFallback(
          [
            {
              role: 'user',
              content: prompt,
            },
          ],
          this.textMaxTokens,
          this.requestTimeoutMs,
          'ai_generate_text',
        );
        return this.completionText(completion);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        throw new Error(`AI provider error: ${message}`);
      }
    });
  }

  private async generateTextWithSystem(
    systemPrompt: string,
    userPrompt: string,
    maxTokens = 1400,
    timeoutMs?: number,
    retryMaxAttemptsOverride?: number,
    temperature = 0.2,
    options?: { cache?: boolean },
  ): Promise<string> {
    const effectiveMaxTokens = Math.min(maxTokens, this.textMaxTokens);

    const generate = async () => {
      try {
        const completion = await this.createCompletionWithModelFallback(
          [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          effectiveMaxTokens,
          timeoutMs ?? this.requestTimeoutMs,
          'ai_generate_text_with_system',
          retryMaxAttemptsOverride,
          temperature,
        );
        return this.completionText(completion);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        throw new Error(`AI provider error: ${message}`);
      }
    };

    if (options?.cache === false) {
      return generate();
    }

    const cacheKey = this.buildResponseCacheKey([
      'system',
      String(effectiveMaxTokens),
      String(temperature),
      systemPrompt,
      userPrompt,
    ]);

    return this.getOrCreateCachedResponse(cacheKey, generate);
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

  private isClothingFamily(family: ProductFamily): boolean {
    return (
      family === 'casual_clothing' || family === 'professional_clothing'
    );
  }

  private detectProductFamily(productName: string): ProductFamily {
    const lc = productName.toLowerCase();
    if (/(laundry|laundary|landuary|detergent|fabric softener|dryer sheets?|stain remover|washing powder|laundromat|linen service)/i.test(lc)) {
      return 'laundry';
    }
    if (
      /(janitorial|cleaning|cleaner|sanitiz|detergent|disinfectant|mop|broom|trash bag|garbage bag|wipes?)/i.test(
        lc,
      )
    ) {
      return 'cleaning';
    }
    if (/(gaming|video game|console|controller|esports|arcade|pc gamer|gamepad)/i.test(lc)) {
      return 'gaming';
    }
    if (/(electronics?|headphones?|earbuds?|charger|cable|adapter|speaker|tablet|phone accessory|smartwatch|camera|led|battery|power bank)/i.test(lc)) {
      return 'electronics';
    }
    if (/\b(suit|blazer|dress shirt|button[- ]?down|button up|uniform|workwear|scrubs?|formalwear|formal wear|corporate apparel|professional clothing|chef coat|lab coat)\b/i.test(lc)) {
      return 'professional_clothing';
    }
    if (/\b(t-?shirt|tee|hoodie|sweater|sweatshirt|jogger|leggings|casual clothing|streetwear|apparel|clothing|garment|fashion)\b/i.test(lc)) {
      return 'casual_clothing';
    }
    if (/(footwear|shoe|shoes|boot|boots|sneaker|sneakers|sandal|slipper|cleat)/i.test(lc)) {
      return 'footwear';
    }
    if (/(sports?|sporting goods|fitness|gym|athletic|exercise|yoga|soccer|basketball|baseball|hockey|golf|outdoor recreation)/i.test(lc)) {
      return 'sports';
    }
    if (/(home kitchen|kitchen|cookware|bakeware|utensil|cutlery|knife set|dinnerware|drinkware|mug|pan|pot|storage container)/i.test(lc)) {
      return 'home_kitchen';
    }
    if (/(bedding|bed sheet|sheet set|pillow|comforter|duvet|mattress protector|blanket|quilt)/i.test(lc)) {
      return 'bedding';
    }
    if (/(furniture|chair|table|desk|sofa|couch|cabinet|shelving|stool|dresser|nightstand)/i.test(lc)) {
      return 'furniture';
    }
    if (/(office|stationery|desk|notebook|planner|printer paper|folder|filing|whiteboard|office supply)/i.test(lc)) {
      return 'office';
    }
    if (/(small appliance|appliance|blender|toaster|air fryer|kettle|coffee maker|microwave|vacuum|humidifier|fan|heater)/i.test(lc)) {
      return 'small_appliances';
    }
    if (/(healthcare|medical|clinic|hospital|patient|wellness|first aid|bandage|mask|gloves|mobility|diagnostic|scrubs?)/i.test(lc)) {
      return 'healthcare';
    }
    if (/(beauty|cosmetic|skincare|skin care|makeup|hair care|salon|spa|nail|fragrance|personal care)/i.test(lc)) {
      return 'beauty';
    }
    if (/(automotive|auto parts?|car care|vehicle|mechanic|garage|detailing|tire|motorcycle|fleet|obd|jump starter)/i.test(lc)) {
      return 'automotive';
    }
    if (/(food|beverage|drink|snack|coffee|tea|restaurant|grocery|candy|sauce|spice|ingredient|bakery|catering)/i.test(lc)) {
      return 'food_beverage';
    }
    if (/(toy|toys|game set|doll|plush|kids|children|puzzle|educational toy|action figure|building blocks)/i.test(lc)) {
      return 'toys';
    }
    if (/(salt\s*lick|lick\s*salt|animal\s*lick|mineral\s*(lick|block|salt)|salt\s*block|lick\s*block|feed\s*supplement|livestock\s*supplement|animal\s*feed|\bcattle\b|\bequine\b|\bhorse\b|\bgoat\b|\bsheep\b|deer\s*feed)/i.test(lc)) {
      return 'farming';
    }
    if (/(pet|pets|dog|cat|aquarium|leash|collar|pet food|litter|grooming|animal care)/i.test(lc)) {
      return 'pets';
    }
    if (/(farming|\bfarm\b|agricultur|garden center|greenhouse|livestock|irrigation|\btractor\b|seed|fertilizer|crop|barn)/i.test(lc)) {
      return 'farming';
    }
    if (
      /(hand tools?|power tools?|tool\s*(kit|kits|set|sets|box|boxes|chest|storage)|wrench|socket|ratchet|screwdriver|pliers|drill|saw|construction|contractor|jobsite|mechanic|automotive repair|hardware|mro|industrial supply|equipment)/i.test(
        lc,
      )
    ) {
      return 'industrial';
    }
    if (
      /(software|saas|platform|app|crm|ai|dashboard|automation|api|system|digital tool|workflow tool|analytics tool)/i.test(
        lc,
      )
    ) {
      return 'software';
    }
    if (/(service|consulting|agency|studio|firm|group|solutions?)/i.test(lc)) {
      return 'services';
    }
    return 'general';
  }

  private familyFallback(productName: string): TargetingSuggestion | null {
    const family = this.detectProductFamily(productName);
    if (!this.isClothingFamily(family)) return null;

    const clean = productName.trim();
    const categories = [
      'Basic Apparel',
      'Value Clothing',
      'Private Label Apparel',
    ];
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
    return values.some((v) =>
      /(apparel|clothing|garment|fashion|shirt|t-?shirt|tee|uniform|textile|fabric|boutique|retail|wholesale)/i.test(
        v,
      ),
    );
  }

  private hasExplicitClothingSignal(values: string[]): boolean {
    return values.some((v) =>
      /\b(apparel|clothing|garment|fashion|shirt|shirts|t-?shirt|tee|hoodie|sweater|sweatshirt|uniform|workwear|formalwear|businesswear|professionalwear|textile|fabric|boutique|menswear|womenswear)\b/i.test(
        v,
      ),
    );
  }

  private isClothingPersonaText(text: string): boolean {
    return /\b(apparel|clothing|garment|fashion|shirt|shirts|t-?shirt|tee|hoodie|sweater|sweatshirt|streetwear|uniform|workwear|formalwear|businesswear|professionalwear|textile|fabric|menswear|womenswear)\b/i.test(
      text,
    );
  }

  private hasSoftwareFinanceSignal(values: string[]): boolean {
    return values.some((v) =>
      /(software|saas|tech|finance|fintech|accounting|bank|insurance|platform|ai|automation|crm|it services)/i.test(
        v,
      ),
    );
  }

  private countMatches(text: string, values: string[]): number {
    return values.reduce((count, raw) => {
      const value = String(raw ?? '')
        .trim()
        .toLowerCase();
      if (!value) return count;
      return text.includes(value) ? count + 1 : count;
    }, 0);
  }

  private scoreFit(
    raw: {
      companyName: string;
      descriptionSnippet?: string;
      location?: string;
    },
    profile: ProductProfile,
  ): number {
    const family = this.detectProductFamily(profile.productName);
    const text = [
      raw.companyName,
      raw.descriptionSnippet ?? '',
      raw.location ?? '',
    ]
      .join(' ')
      .toLowerCase();

    const keywordHits = this.countMatches(text, profile.fitKeywords);
    const industryHits = this.countMatches(text, profile.targetIndustries);
    const regionHits = this.countMatches(text, profile.targetRegions);
    const businessIntent =
      /\b(wholesale|bulk|distributor(s)?|reseller(s)?|supplier(s)?|procurement|purchasing|b2b|trade|dealer(s)?)\b/i.test(
        text,
      );
    const apparelSignal =
      /\b(apparel|clothing|garment|fashion|shirt|t-?shirt|tee|uniform|textile|fabric|boutique|retail)\b/i.test(
        text,
      );
    const softwareFinanceSignal =
      /\b(software|saas|tech|fintech|finance|accounting|bank|insurance|crm|it services|platform|automation|ai)\b/i.test(
        text,
      );
    const governmentSignal =
      /\.(gov|gc)(\.|\/|$)|\b(government|municipal|ministry|department of|city of|county of|public health|official state|official government)\b/i.test(
        text,
      );
    const nonCommercialInfoSignal =
      /\b(association|federation|foundation|council|chamber of commerce|nonprofit|non-profit|not-for-profit|charity|society|institute|board|alliance|coalition|resource center|information portal|consumer guide|buyers guide|member directory)\b/i.test(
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

    if (this.isClothingFamily(family)) {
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

    if (governmentSignal) {
      heuristicScore = Math.min(heuristicScore - 50, 12);
    }
    if (nonCommercialInfoSignal && !businessIntent) {
      heuristicScore = Math.min(heuristicScore - 28, 25);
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

    // Normalize smart quotes and common unicode punctuation.
    const normalizedQuotes = noTrailingComma
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201C\u201D]/g, '"');
    if (normalizedQuotes !== noTrailingComma) attempts.push(normalizedQuotes);

    // Quote unquoted object keys when model emits JS-like objects.
    const quotedKeys = normalizedQuotes.replace(
      /([{,]\s*)([A-Za-z_][A-Za-z0-9_]*)(\s*:)/g,
      '$1"$2"$3',
    );
    if (quotedKeys !== normalizedQuotes) attempts.push(quotedKeys);

    // Convert single-quoted JSON-ish strings to valid JSON strings.
    const singleToDouble = quotedKeys
      .replace(/:\s*'([^'\\]*(?:\\.[^'\\]*)*)'/g, ': "$1"')
      .replace(/\[\s*'([^'\\]*(?:\\.[^'\\]*)*)'\s*\]/g, '["$1"]')
      .replace(/,\s*'([^'\\]*(?:\\.[^'\\]*)*)'/g, ', "$1"');
    if (singleToDouble !== quotedKeys) attempts.push(singleToDouble);

    for (const candidate of attempts) {
      try {
        return JSON.parse(candidate) as T;
      } catch {
        // Keep trying additional candidates.
      }
    }

    throw new Error('Unable to parse model JSON response');
  }

  private stringArray(value: unknown, max: number): string[] {
    return this.normalize(Array.isArray(value) ? value.map(String) : [], max);
  }

  private normalizeApolloFilters(value: unknown): ApolloFilters | null {
    if (!value || typeof value !== 'object') return null;
    const raw = value as Record<string, unknown>;
    const min = clampInt(raw.employee_count_min, 1, 1, 100000);
    const max = clampInt(
      raw.employee_count_max,
      Math.max(min, 250),
      min,
      100000,
    );
    return {
      industries_include: this.stringArray(raw.industries_include, 20),
      industries_exclude: this.stringArray(raw.industries_exclude, 20),
      employee_count_min: min,
      employee_count_max: max,
      keywords: this.stringArray(raw.keywords, 30),
      technologies: this.stringArray(raw.technologies, 20),
      keywords_exclude: this.stringArray(raw.keywords_exclude, 30),
    };
  }

  private normalizeIcpRubric(value: unknown): IcpScoringCriterion[] {
    if (!Array.isArray(value)) return [];
    const rows = value
      .map((item) => {
        if (!item || typeof item !== 'object') return null;
        const raw = item as Record<string, unknown>;
        const criterion = String(
          raw.criterion ?? raw.criteria ?? raw.question ?? raw.name ?? '',
        ).trim();
        if (!criterion) return null;
        const weight = clampInt(raw.weight, 2, 1, 3) as 1 | 2 | 3;
        return { criterion, weight };
      })
      .filter((item): item is IcpScoringCriterion => !!item)
      .slice(0, 5);

    const total = rows.reduce((sum, row) => sum + row.weight, 0);
    if (rows.length === 5 && total === 10) return rows;
    if (!rows.length) return [];

    const normalized = rows.map((row, index) => ({
      ...row,
      weight: (index < 2 ? 3 : 1) as 1 | 2 | 3,
    }));
    while (normalized.length < 5) {
      normalized.push({
        criterion: 'Evidence this company buys or sells the product category',
        weight: 1,
      });
    }
    return normalized.slice(0, 5);
  }

  private personaFromWholesaleRow(
    item: Record<string, unknown>,
    index: number,
  ): BuyerPersona | null {
    const businessType = String(
      item.businessType ?? item.business_type ?? item.name ?? '',
    ).trim();
    if (!businessType) return null;

    const parts = [
      item.purchase_motivation
        ? `Motivation: ${String(item.purchase_motivation).trim()}`
        : '',
      item.company_size ? `Size: ${String(item.company_size).trim()}` : '',
      item.reorder_frequency
        ? `Reorder: ${String(item.reorder_frequency).trim()}`
        : '',
      item.current_source
        ? `Current source: ${String(item.current_source).trim()}`
        : '',
      item.why_switch ? `Why switch: ${String(item.why_switch).trim()}` : '',
      item.reasoning ? String(item.reasoning).trim() : '',
    ].filter(Boolean);

    return {
      id: this.normalizePersonaId(String(item.id ?? ''), index),
      name: String(item.name ?? businessType).trim(),
      businessType,
      reasoning: parts.join(' '),
    };
  }

  private normalizeWholesaleQueryPlan(
    parsed: Record<string, unknown>,
    personas: BuyerPersona[],
    productName: string,
    region: string,
    config: QueryGenerationConfig,
    productCategory = '',
  ): PersonaQuerySetPlan {
    const rawSearchQueries = Array.isArray(parsed.search_queries)
      ? parsed.search_queries
      : [];
    const querySets = personas.map((persona) => ({
      id: persona.id,
      queries: {
        googleSearch: [] as string[],
        openWeb: [] as string[],
        directories: [] as string[],
      },
    }));

    const byIndex = (index: number): PersonaQuerySet =>
      querySets[index % Math.max(1, querySets.length)];

    for (const [index, entry] of rawSearchQueries.entries()) {
      const raw: Record<string, unknown> =
        entry && typeof entry === 'object'
          ? (entry as Record<string, unknown>)
          : { query: entry };
      const text = String(raw.query ?? '').trim();
      if (!text) continue;
      const source = String(raw.source ?? '').toLowerCase();
      const target = byIndex(index);
      if (source.includes('apollo')) {
        target.queries.directories.push(text);
      } else if (source.includes('map')) {
        target.queries.googleSearch.push(text);
      } else {
        target.queries.openWeb.push(text);
      }
    }

    return {
      querySets: querySets.map((row, index) => {
        const persona = personas[index];
        const fallback = persona
          ? this.fallbackQueriesForPersona(
              persona,
              productName,
              region,
              config,
              productCategory,
            )
          : null;
        return {
          id: row.id,
          queries: {
            googleSearch: this.mergeAiWithFallback(
              this.normalize(row.queries.googleSearch, config.googleSearchCount),
              fallback?.queries.googleSearch ?? [],
              config.googleSearchCount,
            ),
            openWeb: this.mergeAiWithFallback(
              this.normalize(row.queries.openWeb, config.openWebCount),
              fallback?.queries.openWeb ?? [],
              config.openWebCount,
            ),
            directories: this.mergeAiWithFallback(
              this.normalize(row.queries.directories, config.directoriesCount),
              fallback?.queries.directories ?? [],
              config.directoriesCount,
            ),
          },
        };
      }),
      apolloFilters: this.normalizeApolloFilters(parsed.apollo_filters),
      icpScoringRubric: this.normalizeIcpRubric(parsed.icp_scoring_rubric),
      coldEmailTemplate:
        String(parsed.cold_email_template ?? '').trim() || null,
      coldEmailPersona:
        personas[0]?.businessType ?? personas[0]?.name ?? null,
    };
  }

  async generatePersonasAndQueries(
    productName: string,
    productCategory: string,
    region: string,
    mode: QueryGenerationMode = 'standard',
    supplierCompanyName?: string,
  ): Promise<Array<BuyerPersona & PersonaQuerySet['queries']>> {
    return this.generatePersonaQuerySet(
      productName,
      productCategory,
      region,
      mode,
      supplierCompanyName,
    );
  }

  private keywordFallback(
    productName: string,
    maxQueries: number,
    preferredRegion?: string,
  ): TargetingSuggestion {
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
      add(
        keywords,
        'talent acquisition',
        'candidate screening',
        'ATS workflow',
      );
    }
    if (/(sales|crm|pipeline|outbound|lead)/i.test(lc)) {
      add(categories, 'Sales Tech', 'CRM');
      add(
        industries,
        'professional services',
        'software and IT services',
        'marketing and advertising',
      );
      add(
        keywords,
        'pipeline management',
        'sales operations',
        'lead generation',
      );
    }
    if (/(fintech|payment|invoice|accounting|bookkeep|billing)/i.test(lc)) {
      add(categories, 'Fintech', 'Accounting Software');
      add(industries, 'financial services', 'accounting', 'insurance');
      add(keywords, 'payments', 'accounts receivable', 'financial operations');
    }
    if (/(health|clinic|medical|ehr|patient)/i.test(lc)) {
      add(categories, 'HealthTech', 'Clinical Operations Software');
      add(
        industries,
        'healthcare providers',
        'medical practices',
        'hospital systems',
      );
      add(
        keywords,
        'care operations',
        'patient workflow',
        'clinical efficiency',
      );
    }
    if (/(education|edtech|school|student|learning|lms)/i.test(lc)) {
      add(categories, 'EdTech', 'Learning Platform');
      add(
        industries,
        'higher education',
        'K-12 education',
        'training services',
      );
      add(
        keywords,
        'learning management',
        'student engagement',
        'course delivery',
      );
    }
    if (/(logistics|supply chain|warehouse|fleet|shipping)/i.test(lc)) {
      add(categories, 'Supply Chain Software', 'Logistics Tech');
      add(
        industries,
        'transportation and logistics',
        'warehousing',
        'manufacturing',
      );
      add(keywords, 'route optimization', 'inventory flow', 'fleet operations');
    }

    if (industries.length === 0) {
      add(categories, 'B2B SaaS');
      add(
        industries,
        'professional services',
        'software and IT services',
        'mid-market businesses',
      );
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
      !region ||
      new RegExp(`\\b${regionEscaped}\\b`, 'i').test(q) ||
      q.toLowerCase().includes(region.toLowerCase());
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
      if (out.some((existing) => existing.toLowerCase() === v.toLowerCase()))
        continue;
      out.push(v);
    }

    return out.slice(0, target);
  }

  private normalizePersonaId(rawId: string, index: number): string {
    const normalized = rawId
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_]/g, '');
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

  private dedupeWords(words: string[]): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const word of words) {
      const clean = word.trim();
      if (!clean) continue;
      if (seen.has(clean)) continue;
      seen.add(clean);
      out.push(clean);
    }
    return out;
  }

  private tokenHashIndex(token: string): number {
    const digest = createHash('sha256').update(token).digest();
    return digest.readUInt32BE(0) % PERSONA_EMBEDDING_DIMENSIONS;
  }

  private textEmbeddingVector(text: string): number[] {
    const vector = Array.from({ length: PERSONA_EMBEDDING_DIMENSIONS }, () => 0);
    const words = this.toCleanWords(text);
    for (const [index, word] of words.entries()) {
      const weight = 1 + Math.min(2, word.length / 12);
      const positionWeight = 1 + Math.max(0, 8 - index) * 0.04;
      vector[this.tokenHashIndex(word)] += weight * positionWeight;
    }
    const magnitude = Math.sqrt(
      vector.reduce((sum, value) => sum + value * value, 0),
    );
    if (magnitude === 0) return vector;
    return vector.map((value) => value / magnitude);
  }

  private cosineSimilarity(left: number[], right: number[]): number {
    const max = Math.min(left.length, right.length);
    let score = 0;
    for (let index = 0; index < max; index += 1) {
      score += left[index] * right[index];
    }
    return score;
  }

  private archetypeText(archetype: PersonaArchetype): string {
    return [
      archetype.label,
      archetype.businessType,
      archetype.buyingMotion,
      archetype.trigger,
      archetype.objection,
      ...archetype.keywords,
    ].join(' ');
  }

  private familyRequiredSignal(family: ProductFamily): RegExp | null {
    const required: Partial<Record<ProductFamily, RegExp>> = {
      cleaning:
        /clean|janitorial|sanit|disinfect|facility|facilities|mro|maintenance|housekeeping|building service|property operations|trash|wipes?|mop|broom/i,
      laundry:
        /laundry|laundromat|linen|detergent|wash and fold|coin laundry|housekeeping|property operations|fabric|stain remover/i,
      electronics:
        /electronics?|charger|cable|adapter|audio|speaker|device|battery|power bank|tablet|phone accessory|camera|smartwatch|led/i,
      gaming:
        /gaming|video game|console|controller|esports|arcade|gamepad|pc gamer/i,
      footwear:
        /footwear|shoe|boot|sneaker|sandal|slipper|cleat|safety footwear/i,
      sports:
        /sports?|sporting goods|fitness|gym|athletic|outdoor|team|club|exercise|yoga|soccer|basketball|baseball|hockey|golf/i,
      home_kitchen:
        /home|kitchen|cookware|bakeware|utensil|cutlery|knife|dinnerware|drinkware|housewares|mug|pan|pot|storage container/i,
      bedding:
        /bedding|bed|sheet|pillow|comforter|duvet|mattress|blanket|quilt|linen program/i,
      office:
        /office|stationery|desk|notebook|planner|printer paper|folder|filing|whiteboard|office supply/i,
      small_appliances:
        /appliance|blender|toaster|air fryer|kettle|coffee maker|microwave|vacuum|humidifier|fan|heater/i,
      healthcare:
        /healthcare|clinic|medical|patient|hospital|wellness|first aid|bandage|mask|gloves|mobility|diagnostic/i,
      beauty:
        /beauty|cosmetic|skincare|skin care|makeup|hair care|salon|spa|nail|fragrance|personal care/i,
      automotive:
        /automotive|auto parts?|car care|vehicle|mechanic|garage|detailing|tire|motorcycle|fleet|obd|jump starter/i,
      food_beverage:
        /food|beverage|foodservice|restaurant|catering|grocery|cafe|bakery|snack|coffee|tea|sauce|spice|ingredient/i,
      toys:
        /toy|toys|kids|children|puzzle|educational toy|action figure|building blocks|doll|plush/i,
      furniture:
        /furniture|chair|table|desk|sofa|couch|cabinet|shelving|stool|dresser|nightstand/i,
      pets:
        /pet|dog|cat|grooming|animal care|veterinary|aquarium|kennel|pet supplies|pet store/i,
      farming:
        /farm|ranch|agricultur|livestock|greenhouse|garden center|nursery|irrigation|tractor|seed|fertilizer|crop|barn|animal feed/i,
      industrial:
        /tool|hardware|industrial|mro|contractor|construction|mechanic|equipment|jobsite|wrench|socket|ratchet|screwdriver|pliers|drill|saw/i,
      software:
        /software|saas|platform|app|crm|api|cloud|dashboard|automation|workflow|analytics|systems integrator|managed service|msp/i,
      services:
        /service|agency|consulting|outsourcing|implementation|studio|firm|operations service|managed service/i,
      casual_clothing:
        /apparel|clothing|garment|fashion|shirt|t-?shirt|tee|hoodie|streetwear|textile|boutique|casualwear|merchandise|womenswear|menswear/i,
      professional_clothing:
        /apparel|clothing|garment|shirt|dress shirt|button|formalwear|formal wear|businesswear|professionalwear|textile|outfitter|menswear|womenswear/i,
    };
    return required[family] ?? null;
  }

  private familyDisallowedSignal(family: ProductFamily): RegExp | null {
    const disallowed: Partial<Record<ProductFamily, RegExp>> = {
      cleaning:
        /healthcare|clinic|medical|patient|foodservice|restaurant|catering|grocery|food|beverage|gift|lifestyle|fashion|apparel|beauty|salon|\bpet\b|\bdog\b|\bcat\b|\bfarm\b|livestock|software|cybersecurity|automotive/i,
      laundry:
        /healthcare|clinic|medical|patient|foodservice|restaurant|catering|grocery|food|beverage|gift|lifestyle|fashion|beauty|salon|\bpet\b|\bdog\b|\bcat\b|\bfarm\b|livestock|software|cybersecurity|automotive/i,
      electronics:
        /janitorial|cleaning|sanitation|laundry|laundromat|linen|detergent|restaurant|foodservice|clinic|medical|fashion|apparel|farm|livestock|beauty|salon|automotive repair/i,
      gaming:
        /janitorial|cleaning|sanitation|laundry|laundromat|linen|restaurant|foodservice|clinic|medical|fashion|apparel|farm|livestock|beauty|salon|automotive repair/i,
      footwear:
        /software|managed service|cybersecurity|janitorial|cleaning|sanitation|laundry|restaurant|foodservice|clinic|medical|beauty|salon|farm|livestock/i,
      sports:
        /software|managed service|cybersecurity|janitorial|cleaning|sanitation|laundry|restaurant|foodservice|clinic|medical|beauty|salon|automotive repair/i,
      home_kitchen:
        /software|managed service|cybersecurity|janitorial|cleaning|sanitation|clinic|medical|automotive|industrial mro|farm|livestock|pet grooming/i,
      bedding:
        /software|managed service|cybersecurity|janitorial|cleaning|sanitation|restaurant|automotive|industrial mro|farm|livestock|pet grooming/i,
      office:
        /restaurant|foodservice|beauty|salon|automotive|farm|livestock|fashion|apparel|laundry|laundromat|pet grooming|gaming|sports/i,
      small_appliances:
        /janitorial|cleaning|sanitation|clinic|medical|fashion|apparel|farm|livestock|automotive repair|pet grooming|gaming/i,
      healthcare:
        /fashion|apparel|restaurant|foodservice|cybersecurity|bank|finance|automotive|farm|livestock|pet grooming|gaming|toy|beauty salon/i,
      beauty:
        /janitorial|cleaning|industrial|automotive|cybersecurity|bank|finance|restaurant|foodservice|farm|livestock|pet grooming|gaming/i,
      automotive:
        /fashion|apparel|restaurant|foodservice|clinic|medical|beauty|salon|software|cybersecurity|bank|finance|pet grooming|laundry|janitorial/i,
      food_beverage:
        /fashion|apparel|cybersecurity|software|automotive|industrial|clinic|medical|bank|finance|pet grooming|laundry|janitorial/i,
      toys:
        /janitorial|cleaning|automotive|industrial|bank|finance|clinic|medical|laundry|laundromat|farm|livestock|beauty|salon/i,
      furniture:
        /janitorial|cleaning|cybersecurity|restaurant|clinic|medical|bank|finance|pet grooming|farm|livestock|laundry|automotive repair/i,
      industrial:
        /healthcare|clinic|medical|patient|foodservice|restaurant|catering|grocery|gift|lifestyle|fashion|apparel|clothing|school|campus|education/i,
      software:
        /foodservice|apparel|clothing|gift|construction|contractor|mechanic|hardware|janitorial|cleaning|laundry|pet|farm|beauty|automotive parts/i,
      services:
        /apparel|clothing|foodservice|restaurant|janitorial supply|laundry supply|pet supply|farm supply|hardware|tool|automotive parts|beauty products|furniture|bedding/i,
      casual_clothing:
        /software|managed service|systems integrator|hospitality|hotel|restaurant|foodservice|clinic|janitorial|cleaning|sanitation|laundry|linen|power tool|hand tool|hardware|industrial supply|security service|cybersecurity|guard service|mro|facility maintenance/i,
      professional_clothing:
        /software|managed service|systems integrator|hospitality|hotel|restaurant|foodservice|janitorial|cleaning|sanitation|laundry|linen|power tool|hand tool|hardware|security service|cybersecurity|guard service|mro|facility maintenance/i,
      pets:
        /janitorial|cleaning|sanitation|laundry|laundromat|linen|detergent|wash and fold|coin laundry|housekeeping|property operations|software|managed service|cybersecurity|industrial|mro|tool|hardware|construction|contractor|foodservice|restaurant/i,
      farming:
        /janitorial|cleaning|sanitation|laundry|laundromat|linen|detergent|wash and fold|coin laundry|housekeeping|property operations|software|managed service|cybersecurity|fashion|apparel|clinic|medical|beauty|salon|pet grooming|kennel|aquarium/i,
    };
    return disallowed[family] ?? null;
  }

  private isArchetypeCompatibleWithProduct(
    archetype: PersonaArchetype,
    productName: string,
    productCategory: string,
  ): boolean {
    const family = this.detectProductFamily(`${productName} ${productCategory}`);
    const text = this.archetypeText(archetype).toLowerCase();
    if (
      !this.isClothingFamily(family) &&
      !this.hasExplicitClothingSignal([productName, productCategory]) &&
      this.isClothingPersonaText(text)
    ) {
      return false;
    }
    const animalMineralPetChannel =
      family === 'farming' &&
      this.isLivestockFeedOrMineralProduct(productName, productCategory) &&
      /\b(pet supply|pet retail|pet stores?|pet category)\b/i.test(text) &&
      !/(grooming|kennel|aquarium)/i.test(text);
    const requiredSignal = this.familyRequiredSignal(family);
    if (requiredSignal && !requiredSignal.test(text) && !animalMineralPetChannel) {
      return false;
    }
    const disallowedSignal = this.familyDisallowedSignal(family);
    if (disallowedSignal?.test(text)) {
      return false;
    }
    if (
      family === 'farming' &&
      this.isLivestockFeedOrMineralProduct(productName, productCategory) &&
      /(grooming|kennel|aquarium|garden center|greenhouse|nursery|irrigation|tractor|farm equipment)/i.test(
        text,
      )
    ) {
      return false;
    }

    return true;
  }

  private buildPersonaDiversityBrief(
    productName: string,
    productCategory: string,
    region: string,
    supplierCompanyName?: string,
    maxAnchors = 7,
  ): PersonaDiversityBrief {
    const normalizedSupplier = supplierCompanyName?.trim() || '';
    const seed = createHash('sha256')
      .update(
        [
          productName.trim().toLowerCase(),
          productCategory.trim().toLowerCase(),
          region.trim().toLowerCase(),
          normalizedSupplier.toLowerCase(),
        ].join('|'),
      )
      .digest('hex')
      .slice(0, 12);
    const targetVector = this.textEmbeddingVector(
      [
        productName,
        productCategory,
        region,
        normalizedSupplier,
        this.detectProductFamily(`${productName} ${productCategory}`),
      ].join(' '),
    );
    const compatibleLibrary = PERSONA_ARCHETYPE_LIBRARY.filter((archetype) =>
      this.isArchetypeCompatibleWithProduct(
        archetype,
        productName,
        productCategory,
      ),
    );
    const scored = compatibleLibrary
      .map((archetype) => {
        const vector = this.textEmbeddingVector(this.archetypeText(archetype));
        return {
          archetype,
          vector,
          relevance: this.cosineSimilarity(targetVector, vector),
        };
      })
      .sort((a, b) => b.relevance - a.relevance);

    const selected: typeof scored = [];
    const candidatePool = scored.slice(0, Math.min(scored.length, 16));
    while (selected.length < maxAnchors && candidatePool.length > 0) {
      let bestIndex = 0;
      let bestScore = Number.NEGATIVE_INFINITY;
      for (const [index, candidate] of candidatePool.entries()) {
        const nearestSelected = selected.length
          ? Math.max(
              ...selected.map((row) =>
                this.cosineSimilarity(candidate.vector, row.vector),
              ),
            )
          : 0;
        const jitter =
          (parseInt(seed.slice(index % 8, (index % 8) + 2), 16) % 17) / 1000;
        const score = candidate.relevance - nearestSelected * 0.38 + jitter;
        if (score > bestScore) {
          bestScore = score;
          bestIndex = index;
        }
      }
      selected.push(candidatePool.splice(bestIndex, 1)[0]);
    }

    const excludedChannels = scored
      .slice(-5)
      .map((row) => row.archetype.businessType);

    return {
      seed,
      anchors: selected.map((row) => row.archetype),
      excludedChannels,
    };
  }

  private formatPersonaDiversityBrief(brief: PersonaDiversityBrief): string {
    const anchors = brief.anchors
      .map(
        (anchor, index) =>
          `${index + 1}. ${anchor.businessType}: buying motion=${anchor.buyingMotion}; trigger=${anchor.trigger}; objection=${anchor.objection}`,
      )
      .join('\n');
    const excluded = brief.excludedChannels.length
      ? brief.excludedChannels.join(', ')
      : 'none';
    return `Persona diversity seed: ${brief.seed}
Nearest-neighbor buyer-channel anchors selected from local embedding search:
${anchors}
Low-fit channels to avoid unless strongly justified: ${excluded}

Use these anchors as options, not a fixed list. Pick the best ${Math.min(
      4,
      Math.max(3, brief.anchors.length),
    )} non-overlapping channels. Each persona must have a different buying motion, trigger, objection, and source-finding strategy.`;
  }

  private splitProductCategories(productCategory: string): string[] {
    return this.normalize(
      productCategory
        .split(/[,;]+/)
        .map((value) => value.trim())
        .filter((value) => value.length > 0),
      8,
    );
  }

  private categoryMatchesProductFamily(
    category: string,
    productFamily: ProductFamily,
  ): boolean {
    if (productFamily === 'general') return true;
    return this.detectProductFamily(category) === productFamily;
  }

  private optimizedCategoryOptions(
    productName: string,
    productCategory: string,
  ): string[] {
    const split = this.splitProductCategories(productCategory);
    const candidates = split.length ? split : [productCategory.trim()].filter(Boolean);
    return candidates;
  }

  private relevantCategoryOptions(
    productName: string,
    productCategory: string,
  ): string[] {
    const candidates = this.optimizedCategoryOptions(productName, productCategory);
    if (candidates.length <= 1) return candidates;

    const productFamily = this.detectProductFamily(productName);
    const fullFamily = this.detectProductFamily(`${productName} ${productCategory}`);
    const family = productFamily === 'general' ? fullFamily : productFamily;
    if (family === 'general') return candidates;

    const matching = candidates.filter((category) =>
      this.categoryMatchesProductFamily(category, family),
    );

    return matching.length ? matching : candidates;
  }

  private primaryCategoryOption(
    productName: string,
    productCategory: string,
  ): string {
    const candidates = this.relevantCategoryOptions(productName, productCategory);
    if (!candidates.length) return productCategory.trim();
    return candidates[0];
  }

  private formatCategoryOptionsLine(
    productName: string,
    productCategory: string,
  ): string {
    const options = this.optimizedCategoryOptions(productName, productCategory);
    if (options.length <= 1) {
      return `Category option: ${(options[0] ?? productCategory.trim()) || 'unknown'}`;
    }
    return `Category options, use as separate clues and combine only when coherent with the product: ${options.join(' | ')}`;
  }

  private productConceptPhrase(
    productName: string,
    productCategory: string,
    maxWords = 8,
  ): string {
    const ignored = new Set([
      'model',
      'series',
      'edition',
      'new',
      'pack',
      'size',
      'unit',
      'units',
    ]);
    const productWords = this.toCleanWords(productName).filter(
      (word) => !ignored.has(word),
    );
    const categoryWords = this.toCleanWords(
      this.primaryCategoryOption(productName, productCategory),
    ).filter(
      (word) =>
        ![
          'general',
          'other',
          'misc',
          'miscellaneous',
          'unknown',
          'default',
          'product',
        ].includes(word),
    );
    const words = this.dedupeWords([...productWords, ...categoryWords]).slice(
      0,
      maxWords,
    );
    if (words.length >= 2) return words.join(' ');

    const family = this.detectProductFamily(`${productName} ${productCategory}`);
    if (family === 'software') return `${productName || 'business'} software solutions`.trim();
    if (family === 'services') return `${productName || 'business'} services`.trim();
    if (family === 'casual_clothing') return `${productName || 'casual'} clothing`.trim();
    if (family === 'professional_clothing') return `${productName || 'professional'} clothing`.trim();

    return (
      productName.trim() ||
      this.primaryCategoryOption(productName, productCategory).trim() ||
      'b2b products'
    )
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private productCategoryQueryPhrases(
    productName: string,
    productCategory: string,
  ): string[] {
    const relevant = this.relevantCategoryOptions(productName, productCategory);
    const options = relevant.length
      ? relevant
      : this.optimizedCategoryOptions(productName, productCategory);
    const productWords = this.toCleanWords(productName).filter(
      (word) => !['model', 'series', 'edition', 'new'].includes(word),
    );
    const productPhrase = productWords.slice(0, 6).join(' ');

    return this.normalize(
      options
        .map((category) =>
          this.dedupeWords([
            ...productWords,
            ...this.toCleanWords(category),
          ])
            .slice(0, 8)
            .join(' '),
        )
        .concat(productPhrase)
        .filter((value) => value.split(/\s+/).filter(Boolean).length >= 2),
      4,
    );
  }

  private inferCategoryContext(
    productName: string,
    productCategory: string,
  ): string {
    const concept = this.productConceptPhrase(productName, productCategory, 8);
    if (concept.split(/\s+/).filter(Boolean).length >= 2) {
      return concept;
    }

    const cleanCategory = this.primaryCategoryOption(
      productName,
      productCategory,
    ).trim();
    const categoryWords = this.toCleanWords(cleanCategory).filter(
      (word) =>
        ![
          'general',
          'other',
          'misc',
          'miscellaneous',
          'unknown',
          'default',
          'product',
        ].includes(word),
    );
    if (categoryWords.length >= 2) {
      return categoryWords.slice(0, 3).join(' ');
    }

    const productWords = this.toCleanWords(productName).filter(
      (word) => !['model', 'series', 'edition', 'new'].includes(word),
    );
    if (categoryWords.length === 1 && productWords.length > 0) {
      return this.dedupeWords([categoryWords[0], ...productWords.slice(0, 2)])
        .slice(0, 3)
        .join(' ');
    }

    const family = this.detectProductFamily(
      `${productName} ${productCategory}`,
    );
    const anchor = productWords.slice(0, 2).join(' ').trim();
    if (family === 'software') {
      return `${anchor || 'business'} software solutions`;
    }
    if (family === 'services') {
      return `${anchor || 'business'} services`;
    }
    if (family === 'casual_clothing') {
      return `${anchor || 'casual'} clothing`;
    }
    if (family === 'professional_clothing') {
      return `${anchor || 'professional'} clothing`;
    }
    if (family === 'industrial') {
      const toolAnchor = productWords.some((word) => word === 'hand')
        ? 'hand tools'
        : productWords.some((word) => word === 'construction')
          ? 'construction tools'
          : anchor || 'industrial tools';
      return toolAnchor;
    }
    if (anchor) {
      return anchor;
    }

    return cleanCategory || productName.trim() || 'b2b products';
  }

  private extractCategoryAnchor(
    productName: string,
    productCategory: string,
  ): string {
    const category = this.primaryCategoryOption(productName, productCategory);
    const fromCategory = this.toCleanWords(category).filter(
      (w) =>
        !['basic', 'general', 'other', 'misc', 'miscellaneous'].includes(w),
    );
    if (fromCategory.length >= 1) {
      return fromCategory.slice(0, 2).join(' ');
    }
    const fromProduct = this.toCleanWords(productName).filter(
      (w) =>
        ![
          'mens',
          'womens',
          'women',
          'men',
          'button',
          'down',
          'pack',
          'size',
        ].includes(w),
    );
    return fromProduct.slice(0, 2).join(' ') || 'business';
  }

  private containsAny(text: string, words: string[]): boolean {
    return words.some((w) => text.includes(w));
  }

  private isUniformOrWorkwearProduct(
    productName: string,
    productCategory: string,
  ): boolean {
    const text = `${productName} ${productCategory}`.toLowerCase();
    return /(uniform|workwear|industrial|safety|hospitality uniform|corporate apparel|dress shirt|formalwear|formal wear)/i.test(
      text,
    );
  }

  private isOperationalUniformOrWorkwearProduct(
    productName: string,
    productCategory: string,
  ): boolean {
    const text = `${productName} ${productCategory}`.toLowerCase();
    return /\b(uniform|workwear|scrubs?|chef coat|lab coat|safety apparel|hi[-\s]?vis|medical apparel|hospitality uniform|corporate uniform)\b/i.test(
      text,
    );
  }

  private isLivestockFeedOrMineralProduct(
    productName: string,
    productCategory: string,
  ): boolean {
    const text = `${productName} ${productCategory}`.toLowerCase();
    return /(salt\s*lick|lick\s*salt|animal\s*lick|mineral\s*(lick|block|salt|supplement)|salt\s*block|lick\s*block|feed\s*supplement|livestock\s*supplement|animal\s*feed|\bcattle\b|\bequine\b|\bhorse\b|\bgoat\b|\bsheep\b|deer\s*feed|pasture|ranch)/i.test(
      text,
    );
  }

  private isGenericBusinessType(value: string): boolean {
    const v = value.trim().toLowerCase();
    if (!v) return true;
    if (v.length < 6) return true;
    return (
      /^(buyers?|business(es)?|companies|customers?|procurement|purchasing|retail|wholesale)$/i.test(
        v,
      ) ||
      /^(specialty\s+)?retail(ers?| chains?| buyers?)$/.test(v) ||
      /^(institutional|corporate)\s+procurement( teams?| programs?)?$/.test(v)
    );
  }

  private categoryBusinessType(
    category: string,
    businessType: string,
  ): string {
    const cleanBusinessType = businessType.trim();
    const categoryWords = this.toCleanWords(category).filter(
      (word) =>
        ![
          'basic',
          'general',
          'other',
          'misc',
          'miscellaneous',
          'product',
          'products',
        ].includes(word),
    );
    if (!categoryWords.length) return cleanBusinessType;

    const businessWords = new Set(this.toCleanWords(cleanBusinessType));
    const overlaps = categoryWords.some((word) => {
      const singular = word.replace(/s$/, '');
      return (
        businessWords.has(word) ||
        businessWords.has(`${word}s`) ||
        (singular.length > 2 && businessWords.has(singular))
      );
    });
    if (overlaps) return cleanBusinessType;

    return `${categoryWords.slice(0, 3).join(' ')} ${cleanBusinessType}`;
  }

  private compactBusinessType(value: string): string {
    return value
      .trim()
      .toLowerCase()
      .replace(/\bpets\s+pet\b/g, 'pet')
      .replace(/\bpet\s+pets\b/g, 'pet')
      .replace(/\bfarming\s+farm\b/g, 'farm')
      .replace(/\bfarm\s+farming\b/g, 'farm')
      .replace(/\banimals?\s+animal\b/g, 'animal')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private trimDanglingQueryWords(value: string): string {
    const words = value
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .split(/\s+/)
      .filter(Boolean);
    const dangling = new Set([
      'and',
      'or',
      'for',
      'with',
      'of',
      'to',
      'in',
      'near',
      'the',
      'a',
      'an',
    ]);
    while (words.length > 1 && dangling.has(words[words.length - 1])) {
      words.pop();
    }
    return words.join(' ');
  }

  private titleCaseWords(value: string): string {
    const smallWords = new Set(['and', 'or', 'of', 'for', 'to', 'in']);
    return value
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .split(' ')
      .map((word, index) =>
        index > 0 && smallWords.has(word)
          ? word
          : word.charAt(0).toUpperCase() + word.slice(1),
      )
      .join(' ');
  }

  private personaNameFromBusinessType(
    businessType: string,
    family: ProductFamily,
  ): string {
    const value = businessType.trim().toLowerCase();
    const commonNames: Array<[RegExp, string]> = [
      [/private label/i, 'Private Label Buyer'],
      [/import export|trader/i, 'Import Export Trader'],
      [/marketplace|online|shopify|ecommerce/i, 'Online Marketplace Seller'],
      [/institutional|procurement program/i, 'Institutional Procurement Buyer'],
      [/distributor|distribution/i, 'Distributor'],
      [/retail|store|chain|category buyer/i, 'Retail Category Buyer'],
      [/wholesale|wholesaler/i, 'Wholesale Buyer'],
    ];

    const byFamily: Partial<Record<ProductFamily, Array<[RegExp, string]>>> = {
      sports: [
        [/sporting goods.*distributor|sports.*distributor/i, 'Sporting Goods Distributor'],
        [/fitness|athletic.*retail/i, 'Fitness Retail Buyer'],
        [/team|club|league/i, 'Team and Club Supplier'],
        [/outdoor|recreation/i, 'Outdoor Recreation Buyer'],
        [/online|marketplace|shopify|ecommerce/i, 'Sports Marketplace Seller'],
      ],
      gaming: [
        [/gaming.*distributor|accessories.*distributor/i, 'Gaming Accessories Distributor'],
        [/video game|console.*retail/i, 'Video Game Retail Buyer'],
        [/esports|arcade/i, 'Esports Venue Buyer'],
      ],
      electronics: [
        [/electronics.*distributor/i, 'Consumer Electronics Distributor'],
        [/electronics.*retail/i, 'Electronics Retail Category Buyer'],
      ],
      home_kitchen: [
        [/housewares|home and kitchen.*distributor/i, 'Housewares Distributor'],
        [/kitchen.*retail|kitchenware/i, 'Kitchen Retail Buyer'],
        [/restaurant|foodservice/i, 'Restaurant Supply Buyer'],
      ],
      small_appliances: [
        [/appliance.*distributor/i, 'Small Appliance Distributor'],
        [/appliance.*retail/i, 'Appliance Retail Buyer'],
        [/hospitality/i, 'Hospitality Appliance Buyer'],
      ],
      office: [
        [/office.*distributor/i, 'Office Supply Distributor'],
        [/stationery|office.*retail/i, 'Stationery Retail Buyer'],
        [/corporate/i, 'Corporate Office Procurement'],
        [/education/i, 'Education Supply Buyer'],
      ],
      beauty: [
        [/beauty.*distributor|salon supply.*distributor/i, 'Beauty Supply Distributor'],
        [/salon|spa/i, 'Salon Supply Buyer'],
        [/beauty.*retail/i, 'Beauty Retail Category Buyer'],
      ],
      footwear: [
        [/footwear.*distributor|shoe.*distributor/i, 'Footwear Distributor'],
        [/shoe|footwear.*retail/i, 'Shoe Retail Buyer'],
        [/safety footwear|work boot/i, 'Safety Footwear Supplier'],
      ],
      industrial: [
        [/industrial supply|mro/i, 'Industrial Supply House'],
        [/contractor|construction/i, 'Contractor Supply Distributor'],
        [/hardware/i, 'Hardware Retail Buyer'],
        [/tool/i, 'Tool Distributor'],
      ],
      pets: [
        [/pet supply.*distributor/i, 'Pet Supply Distributor'],
        [/pet.*retail|pet store/i, 'Pet Retail Category Buyer'],
        [/grooming|kennel/i, 'Grooming and Kennel Buyer'],
        [/veterinary|animal-care/i, 'Veterinary Supply Buyer'],
      ],
      farming: [
        [/co-op|coop|cooperative/i, 'Agricultural Co-op Buyer'],
        [/livestock|feed|mineral|ranch/i, 'Livestock Feed Distributor'],
        [/farm.*retail|rural/i, 'Rural Farm Retail Buyer'],
        [/greenhouse|garden center|nursery/i, 'Greenhouse Supply Buyer'],
      ],
    };

    for (const [pattern, label] of [...(byFamily[family] ?? []), ...commonNames]) {
      if (pattern.test(value)) return label;
    }

    return this.titleCaseWords(
      value
        .replace(/\b(buyers?|teams?|programs?|companies|businesses)\b/g, '')
        .replace(/\s+/g, ' ')
        .trim() || businessType,
    );
  }

  private refinePersonaName(
    persona: BuyerPersona,
    businessType: string,
    productName: string,
    productCategory: string,
  ): string {
    const family = this.detectProductFamily(
      `${productName} ${productCategory}`,
    );
    const name = persona.name.trim();
    const text = `${name} ${persona.reasoning}`.toLowerCase();
    const businessTypeHasFamilySignal =
      this.familyRequiredSignal(family)?.test(businessType) ?? false;
    const nameHasFamilySignal =
      this.familyRequiredSignal(family)?.test(name) ?? family === 'general';
    const nameHasDisallowedSignal =
      this.familyDisallowedSignal(family)?.test(name) ?? false;
    const clothingNameMismatch =
      !this.isClothingFamily(family) &&
      !this.hasExplicitClothingSignal([productName, productCategory]) &&
      this.isClothingPersonaText(name);

    if (family === 'pets') {
      if (/industrial|mro|tool|hardware|construction|contractor/i.test(name)) {
        if (/retail|store|chain/i.test(businessType)) return 'Pet Retail Category Buyer';
        if (/online|marketplace|shopify|ecommerce/i.test(businessType)) return 'Online Pet Supply Retailer';
        if (/private label|brand/i.test(businessType)) return 'Private Label Pet Product Buyer';
        if (/veterinary|clinic/i.test(businessType)) return 'Veterinary Supply Buyer';
        return 'Pet Supply Distributor';
      }
      if (/pet|dog|cat|animal|veterinary|aquarium|grooming|kennel/i.test(name)) {
        return name;
      }
      if (/grooming|kennel/i.test(businessType)) return 'Grooming and Kennel Buyer';
      if (/retail|store|chain/i.test(businessType)) return 'Pet Retail Category Buyer';
      if (/online|marketplace|shopify|ecommerce/i.test(businessType)) return 'Online Pet Supply Retailer';
      return 'Pet Supply Distributor';
    }

    if (
      family === 'farming' &&
      /pet grooming|kennel|aquarium|laundry|janitorial|industrial supply/i.test(
        name,
      )
    ) {
      if (/co-op|coop|cooperative/i.test(businessType)) return 'Agricultural Co-op Buyer';
      if (/feed|livestock|mineral|ranch/i.test(businessType)) return 'Livestock Feed Distributor';
      return 'Farm and Ranch Supply Dealer';
    }

    if (
      family !== 'general' &&
      businessTypeHasFamilySignal &&
      (!nameHasFamilySignal || nameHasDisallowedSignal || clothingNameMismatch)
    ) {
      return this.personaNameFromBusinessType(businessType, family);
    }

    if (this.familyDisallowedSignal(family)?.test(text)) {
      const anchor = this.extractCategoryAnchor(productName, productCategory);
      return `${anchor
        .split(/\s+/)
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(' ')} Buyer`;
    }

    return name || businessType;
  }

  private mergeAiWithFallback(
    primary: string[],
    fallback: string[],
    max: number,
  ): string[] {
    const normalizedPrimary = this.normalize(primary, max);
    if (normalizedPrimary.length >= max) return normalizedPrimary.slice(0, max);
    const normalizedFallback = this.normalize(fallback, max);
    return this.normalize(
      [...normalizedPrimary, ...normalizedFallback],
      max,
    ).slice(0, max);
  }

  private refineBusinessType(
    persona: BuyerPersona,
    productName: string,
    productCategory: string,
  ): string {
    const family = this.detectProductFamily(
      `${productName} ${productCategory}`,
    );
    const combined =
      `${persona.name} ${persona.businessType} ${persona.reasoning}`.toLowerCase();
    const existing = persona.businessType.trim().toLowerCase();
    const anchor = this.extractCategoryAnchor(productName, productCategory);

    if (this.isClothingFamily(family)) {
      if (!this.isGenericBusinessType(existing)) {
        return existing;
      }

      const operationalUniformProduct = this.isOperationalUniformOrWorkwearProduct(
        productName,
        productCategory,
      );
      if (this.containsAny(combined, ['private label', 'label', 'brand']))
        return 'private label apparel buyers';
      if (this.containsAny(combined, ['womenswear', 'women', 'womens', 'women s']))
        return 'womenswear and professional clothing retail buyers';
      if (this.containsAny(combined, ['menswear', 'men', 'mens', 'men s']))
        return 'menswear and professional clothing retail buyers';
      if (this.containsAny(combined, ['dress shirt', 'button', 'formal']))
        return 'professional shirt distributors';
      if (this.containsAny(combined, ['retail', 'discount', 'value']))
        return 'value apparel retail buyers';
      if (this.containsAny(combined, ['import', 'export', 'trade']))
        return 'apparel import export traders';
      if (operationalUniformProduct && this.containsAny(combined, ['uniform', 'corporate']))
        return 'corporate uniform distributors';
      if (operationalUniformProduct && this.containsAny(combined, ['workwear', 'industrial', 'staffing']))
        return 'workwear distributors';
      if (operationalUniformProduct && this.containsAny(combined, ['institution', 'school', 'government']))
        return 'institutional uniform procurement programs';
      if (!operationalUniformProduct) return `${anchor} apparel distributors`;
      return `${anchor} apparel distributors`;
    }

    if (family === 'software') {
      if (!this.isGenericBusinessType(existing)) {
        return existing;
      }
      if (this.containsAny(combined, ['reseller', 'partner', 'channel']))
        return 'software resellers and channel partners';
      if (
        this.containsAny(combined, ['consult', 'integrator', 'implementation'])
      )
        return 'systems integrators and implementation consultancies';
      if (this.containsAny(combined, ['it', 'managed', 'msp']))
        return 'managed service providers and it services firms';
      if (this.containsAny(combined, ['enterprise', 'procurement', 'buyer']))
        return 'enterprise software procurement teams';
      if (this.containsAny(combined, ['outsource', 'operations', 'service']))
        return 'outsourced operations service providers';
      if (/(software|saas|platform|technology|it services)/i.test(existing)) {
        return existing;
      }
      return `${anchor} software procurement teams`;
    }

    if (family === 'services') {
      if (!this.isGenericBusinessType(existing)) {
        return existing;
      }
      if (this.containsAny(combined, ['agency', 'consult']))
        return `${anchor} consulting buyers`;
      if (this.containsAny(combined, ['enterprise', 'procurement']))
        return `${anchor} enterprise procurement teams`;
      if (this.containsAny(combined, ['reseller', 'partner']))
        return `${anchor} reseller partners`;
      if (/(services|consulting|agency|outsourcing)/i.test(existing)) {
        return existing;
      }
      return `${anchor} service procurement teams`;
    }

    if (family === 'industrial') {
      if (
        !this.isGenericBusinessType(existing) &&
        /(tool|hardware|industrial|mro|contractor|construction|mechanic|automotive|equipment|dealer|distributor|supply)/i.test(
          existing,
        )
      ) {
        return existing;
      }
      if (this.containsAny(combined, ['automotive', 'mechanic', 'garage']))
        return `${anchor} automotive repair tool suppliers`;
      if (this.containsAny(combined, ['construction', 'contractor', 'jobsite']))
        return `${anchor} contractor supply distributors`;
      if (this.containsAny(combined, ['mro', 'maintenance', 'facilities', 'industrial']))
        return `${anchor} industrial mro suppliers`;
      if (this.containsAny(combined, ['hardware', 'counter', 'building materials']))
        return `${anchor} hardware and building supply buyers`;
      if (this.containsAny(combined, ['rental', 'fleet', 'equipment']))
        return `${anchor} equipment rental and fleet maintenance buyers`;
      if (this.containsAny(combined, ['private label', 'label', 'brand']))
        return `${anchor} private label tool sourcing teams`;
      if (this.containsAny(combined, ['import', 'export', 'trade']))
        return `${anchor} import export tool traders`;
      if (this.containsAny(combined, ['distributor', 'distribution', 'dealer']))
        return `${anchor} distributors and dealers`;
      return `${anchor} contractor and industrial supply buyers`;
    }

    if (family === 'cleaning') {
      if (
        !this.isGenericBusinessType(existing) &&
        /(clean|janitorial|sanit|disinfect|facility|facilities|mro|maintenance|housekeeping|building service|property operations)/i.test(
          existing,
        )
      ) {
        return existing;
      }
      if (this.containsAny(combined, ['janitorial', 'sanitation', 'disinfect']))
        return `${anchor} janitorial supply distributors`;
      if (this.containsAny(combined, ['commercial cleaning', 'building service', 'contract cleaner']))
        return `${anchor} commercial cleaning contractors`;
      if (this.containsAny(combined, ['facility', 'facilities', 'mro', 'maintenance']))
        return `${anchor} facilities maintenance suppliers`;
      if (this.containsAny(combined, ['housekeeping', 'property operations', 'property']))
        return `${anchor} housekeeping and property operations buyers`;
      if (this.containsAny(combined, ['distributor', 'distribution', 'wholesale']))
        return `${anchor} janitorial distributors`;
      return `${anchor} janitorial and facility supply buyers`;
    }

    if (family === 'laundry') {
      if (
        !this.isGenericBusinessType(existing) &&
        /(laundry|laundromat|linen|detergent|wash and fold|coin laundry|housekeeping|property operations)/i.test(
          existing,
        )
      ) {
        return existing;
      }
      if (this.containsAny(combined, ['laundromat', 'coin laundry', 'wash and fold']))
        return `${anchor} laundromat operators`;
      if (this.containsAny(combined, ['linen', 'linen service', 'route']))
        return `${anchor} linen service suppliers`;
      if (this.containsAny(combined, ['housekeeping', 'property operations', 'property']))
        return `${anchor} housekeeping and property operations buyers`;
      if (this.containsAny(combined, ['detergent', 'fabric', 'stain']))
        return `${anchor} laundry supply distributors`;
      if (this.containsAny(combined, ['distributor', 'distribution', 'wholesale']))
        return `${anchor} commercial laundry distributors`;
      return `${anchor} commercial laundry buyers`;
    }

    if (family === 'sports') {
      if (
        !this.isGenericBusinessType(existing) &&
        /(sports?|sporting goods|fitness|gym|athletic|outdoor|team|club|exercise|yoga|soccer|basketball|baseball|hockey|golf|recreation)/i.test(
          existing,
        )
      ) {
        return existing;
      }
      if (this.containsAny(combined, ['sporting goods', 'distributor', 'distribution', 'wholesale']))
        return `${anchor} sporting goods distributors`;
      if (this.containsAny(combined, ['fitness', 'athletic', 'gym', 'exercise', 'yoga']))
        return `${anchor} fitness and athletic retail category buyers`;
      if (this.containsAny(combined, ['team', 'club', 'league', 'school']))
        return `${anchor} team sports and club equipment suppliers`;
      if (this.containsAny(combined, ['outdoor', 'recreation']))
        return `${anchor} outdoor recreation retail buyers`;
      if (this.containsAny(combined, ['marketplace', 'shopify', 'ecommerce', 'online']))
        return `${anchor} online sports marketplace sellers`;
      return `${anchor} sporting goods distributors`;
    }

    if (family === 'pets') {
      if (this.isLivestockFeedOrMineralProduct(productName, productCategory)) {
        return `${anchor} livestock and farm supply buyers`;
      }
      if (
        !this.isGenericBusinessType(existing) &&
        /(pet|dog|cat|grooming|animal care|veterinary|aquarium|kennel)/i.test(
          existing,
        )
      ) {
        return existing;
      }
      if (this.containsAny(combined, ['grooming', 'kennel', 'animal care']))
        return `${anchor} grooming and kennel supply buyers`;
      if (this.containsAny(combined, ['retail', 'store', 'chain']))
        return `${anchor} pet retail category buyers`;
      if (this.containsAny(combined, ['veterinary', 'clinic', 'animal hospital']))
        return `${anchor} veterinary and animal-care buyers`;
      if (this.containsAny(combined, ['aquarium', 'fish']))
        return `${anchor} aquarium supply buyers`;
      if (this.containsAny(combined, ['marketplace', 'shopify', 'ecommerce']))
        return `${anchor} online pet supply retailers`;
      if (this.containsAny(combined, ['private label', 'label', 'brand']))
        return `${anchor} private label pet product buyers`;
      return `${anchor} pet supply distributors`;
    }

    if (family === 'farming') {
      const livestockFeedProduct = this.isLivestockFeedOrMineralProduct(
        productName,
        productCategory,
      );
      if (
        !this.isGenericBusinessType(existing) &&
        /(farm|ranch|agricultur|livestock|greenhouse|garden center|nursery|irrigation|tractor|seed|fertilizer|crop|barn|pet supply|pet retail|pet store)/i.test(
          existing,
        ) &&
        (!livestockFeedProduct ||
          /(farm|ranch|agricultur|livestock|feed|mineral|cattle|equine|horse|goat|sheep|barn|rural|pet supply|pet retail|pet store)/i.test(
            existing,
          ))
      ) {
        return existing;
      }
      if (livestockFeedProduct) {
        if (this.containsAny(combined, ['pet retail', 'pet store', 'pet supply']))
          return `${anchor} pet supply and farm animal retail buyers`;
        if (this.containsAny(combined, ['co-op', 'coop', 'cooperative']))
          return `${anchor} agricultural co-op feed buyers`;
        if (this.containsAny(combined, ['ranch', 'livestock', 'barn', 'feed', 'cattle', 'horse', 'equine']))
          return `${anchor} livestock feed and farm supply dealers`;
        if (this.containsAny(combined, ['retail', 'store', 'dealer', 'distributor', 'wholesale']))
          return `${anchor} rural farm supply retailers`;
        return `${anchor} livestock feed and farm supply dealers`;
      }
      if (this.containsAny(combined, ['co-op', 'coop', 'cooperative']))
        return `${anchor} agricultural co-op procurement buyers`;
      if (this.containsAny(combined, ['greenhouse', 'garden', 'nursery']))
        return `${anchor} garden center and greenhouse distributors`;
      if (this.containsAny(combined, ['livestock', 'ranch', 'barn', 'feed']))
        return `${anchor} farm and ranch supply dealers`;
      if (this.containsAny(combined, ['dealer', 'distributor', 'wholesale']))
        return `${anchor} agricultural supply distributors`;
      if (this.containsAny(combined, ['equipment', 'tractor', 'irrigation']))
        return `${anchor} farm equipment and irrigation dealers`;
      return `${anchor} farm and ranch supply dealers`;
    }

    if (this.containsAny(combined, ['import', 'export', 'trade']))
      return `${anchor} import export traders`;
    if (this.containsAny(combined, ['private label', 'label', 'brand']))
      return `${anchor} private label buyers`;
    if (this.containsAny(combined, ['institution', 'school', 'government']))
      return `${anchor} institutional procurement programs`;
    if (this.containsAny(combined, ['retail', 'store', 'chain']))
      return `${anchor} retail buyers`;
    if (this.containsAny(combined, ['distributor', 'distribution']))
      return `${anchor} distributors`;
    if (this.containsAny(combined, ['wholesale', 'wholesaler']))
      return `${anchor} wholesalers`;

    return `${anchor} distributors`;
  }

  private refinePersonas(
    personas: BuyerPersona[],
    productName: string,
    productCategory: string,
  ): BuyerPersona[] {
    const seenBusinessTypes = new Set<string>();
    const refined: BuyerPersona[] = [];

    for (const [index, persona] of personas.entries()) {
      const businessType = this.refineBusinessType(
        persona,
        productName,
        productCategory,
      );
      const compactBusinessType = this.compactBusinessType(businessType);
      const name = this.refinePersonaName(
        persona,
        compactBusinessType,
        productName,
        productCategory,
      );
      const candidate = {
        id: this.normalizePersonaId(persona.id, index),
        name,
        businessType: compactBusinessType,
        reasoning: persona.reasoning,
      };
      if (
        this.personaFamilyAlignmentIssue(
          candidate,
          productName,
          productCategory,
        )
      ) {
        continue;
      }
      const key = businessType.toLowerCase();
      if (seenBusinessTypes.has(key)) continue;
      seenBusinessTypes.add(key);
      refined.push(candidate);
    }

    return refined;
  }

  private categoryAnchorWords(
    productName: string,
    productCategory: string,
  ): string[] {
    const stopWords = new Set([
      'with',
      'and',
      'for',
      'from',
      'your',
      'this',
      'that',
      'basic',
      'general',
      'product',
      'products',
      'solution',
      'solutions',
      'service',
      'services',
      'system',
      'systems',
      'platform',
      'platforms',
      'bundle',
      'bundles',
      'pack',
      'packs',
      'set',
      'sets',
    ]);

    return this.dedupeWords(
      this.toCleanWords(`${productName} ${productCategory}`).filter(
        (word) => word.length > 3 && !stopWords.has(word),
      ),
    ).slice(0, 8);
  }

  private hasWholesaleSignal(text: string): boolean {
    return /(wholesale|bulk|moq|minimum order|case pack|pallet|reorder|resell|resale|procurement|margin|assortment|turnover)/i.test(
      text,
    );
  }

  private looksTemplatedReasoning(reasoning: string): boolean {
    const normalized = reasoning.toLowerCase();
    if (normalized.length < 90) return true;
    return /(ideal buyer|good fit|high demand|buy in volume|broad demand|many businesses)/i.test(
      normalized,
    );
  }

  private personaSimilarity(left: BuyerPersona, right: BuyerPersona): number {
    return this.cosineSimilarity(
      this.textEmbeddingVector(
        `${left.name} ${left.businessType} ${left.reasoning}`,
      ),
      this.textEmbeddingVector(
        `${right.name} ${right.businessType} ${right.reasoning}`,
      ),
    );
  }

  private forbiddenDriftTerms(
    productName: string,
    productCategory: string,
  ): string[] {
    const family = this.detectProductFamily(
      `${productName} ${productCategory}`,
    );
    if (!this.isClothingFamily(family)) {
      const terms = [
        'apparel',
        'clothing',
        'garment',
        'fashion',
        'streetwear',
        'hoodie',
        'uniform',
        'workwear',
      ];
      if (family === 'industrial') {
        terms.push(
          'healthcare',
          'clinic',
          'medical',
          'patient',
          'foodservice',
          'restaurant',
          'catering',
          'grocery',
          'gift',
          'lifestyle',
          'fashion',
        );
      }
      if (family === 'cleaning' || family === 'laundry') {
        terms.push(
          'healthcare',
          'clinic',
          'medical',
          'patient',
          'foodservice',
          'restaurant',
          'catering',
          'grocery',
          'food',
          'beverage',
          'gift',
          'lifestyle',
          'fashion',
          'beauty',
          'salon',
        );
      }
      if (family === 'pets' || family === 'farming') {
        terms.push(
          'janitorial',
          'cleaning',
          'sanitation',
          'laundry',
          'laundromat',
          'linen',
          'detergent',
          'wash and fold',
          'housekeeping',
          'property operations',
          'software',
          'managed service',
          'cybersecurity',
        );
      }
      return terms;
    }

    if (
      family === 'casual_clothing' ||
      !this.isUniformOrWorkwearProduct(productName, productCategory)
    ) {
      return [
        'uniform',
        'workwear',
        'formalwear',
        'formal',
        'industrial',
        'janitorial',
        'cleaning',
        'sanitation',
        'security',
        'cybersecurity',
        'software',
        'managed service',
        'facility maintenance',
      ];
    }

    return [
      'janitorial',
      'cleaning',
      'sanitation',
      'cybersecurity',
      'software',
      'managed service',
      'facility maintenance',
    ];
  }

  private firstForbiddenDriftTerm(
    text: string,
    forbiddenTerms: string[],
  ): string | null {
    const normalized = text.toLowerCase();
    for (const term of forbiddenTerms) {
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`\\b${escaped}\\b`, 'i').test(normalized)) {
        return term;
      }
    }
    return null;
  }

  private personaFamilyAlignmentIssue(
    persona: BuyerPersona,
    productName: string,
    productCategory: string,
  ): string | null {
    const family = this.detectProductFamily(
      `${productName} ${productCategory}`,
    );
    const text =
      `${persona.name} ${persona.businessType} ${persona.reasoning}`.toLowerCase();
    if (
      !this.isClothingFamily(family) &&
      !this.hasExplicitClothingSignal([productName, productCategory]) &&
      this.isClothingPersonaText(text)
    ) {
      return 'contains a clothing/apparel persona for a non-clothing product';
    }
    const disallowed = this.familyDisallowedSignal(family);
    if (disallowed?.test(text)) {
      return `contains an off-family buyer vertical for ${family}`;
    }
    const animalMineralPetChannel =
      family === 'farming' &&
      this.isLivestockFeedOrMineralProduct(productName, productCategory) &&
      /\b(pet supply|pet retail|pet stores?|pet category)\b/i.test(text) &&
      !/(grooming|kennel|aquarium)/i.test(text);
    const required = this.familyRequiredSignal(family);
    if (required && !required.test(text) && !animalMineralPetChannel) {
      return `does not include a ${family} product-family buying signal`;
    }
    if (
      family === 'farming' &&
      this.isLivestockFeedOrMineralProduct(productName, productCategory) &&
      /(grooming|kennel|aquarium|garden center|greenhouse|nursery|irrigation|tractor|farm equipment)/i.test(
        text,
      )
    ) {
      return 'does not match the livestock/feed/mineral use case';
    }
    return null;
  }

  private assessPersonaAlignment(
    personas: BuyerPersona[],
    productName: string,
    productCategory: string,
  ): { valid: boolean; feedback: string[] } {
    const feedback: string[] = [];
    if (personas.length < 3) {
      feedback.push(
        'Generate at least 3 distinct personas with non-overlapping buyer channels.',
      );
    }

    const forbiddenTerms = this.forbiddenDriftTerms(
      productName,
      productCategory,
    );
    const anchors = this.categoryAnchorWords(productName, productCategory);

    let anchoredCount = 0;
    let genericCount = 0;
    let wholesaleReasoningCount = 0;
    let productReasoningCount = 0;
    let templatedReasoningCount = 0;

    personas.forEach((persona, index) => {
      const text =
        `${persona.name} ${persona.businessType} ${persona.reasoning}`.toLowerCase();
      const reasoning = persona.reasoning.toLowerCase();
      const driftTerm = this.firstForbiddenDriftTerm(text, forbiddenTerms);
      if (driftTerm) {
        feedback.push(
          `Persona ${index + 1} drifts from product context via "${driftTerm}". Remove off-category channels.`,
        );
      }
      const familyIssue = this.personaFamilyAlignmentIssue(
        persona,
        productName,
        productCategory,
      );
      if (familyIssue) {
        feedback.push(
          `Persona ${index + 1} ${familyIssue}. Replace it with a product-specific wholesale buyer.`,
        );
      }
      if (anchors.length > 0 && this.containsAny(text, anchors)) {
        anchoredCount += 1;
      }
      if (this.hasWholesaleSignal(reasoning)) {
        wholesaleReasoningCount += 1;
      }
      if (anchors.length === 0 || this.containsAny(reasoning, anchors)) {
        productReasoningCount += 1;
      }
      if (this.looksTemplatedReasoning(reasoning)) {
        templatedReasoningCount += 1;
      }
      if (this.isGenericBusinessType(persona.businessType)) {
        genericCount += 1;
      }
    });

    for (let left = 0; left < personas.length; left += 1) {
      for (let right = left + 1; right < personas.length; right += 1) {
        const similarity = this.personaSimilarity(personas[left], personas[right]);
        if (similarity >= 0.82) {
          feedback.push(
            `Personas ${left + 1} and ${right + 1} are too semantically similar (${similarity.toFixed(
              2,
            )}); replace one with a different buyer channel, trigger, and sourcing path.`,
          );
        }
      }
    }

    if (
      anchors.length > 0 &&
      anchoredCount < Math.max(2, Math.ceil(personas.length / 3))
    ) {
      feedback.push(
        'Persona business types do not reference enough product/category anchor terms.',
      );
    }
    if (genericCount > Math.floor(personas.length / 2)) {
      feedback.push(
        'Too many personas have generic businessType labels; make each channel specific.',
      );
    }
    if (wholesaleReasoningCount < Math.max(2, Math.ceil(personas.length / 2))) {
      feedback.push(
        'Reasoning must include wholesale buying mechanics (MOQ, margin, bulk, resale, reorder cadence).',
      );
    }
    if (productReasoningCount < Math.max(2, Math.ceil(personas.length / 2))) {
      feedback.push(
        'Reasoning is too generic; tie each persona to concrete product/category use cases.',
      );
    }
    if (templatedReasoningCount > Math.floor(personas.length / 2)) {
      feedback.push(
        'Reasoning reads templated. Add specific operational triggers and objections per buyer type.',
      );
    }

    return {
      valid: feedback.length === 0,
      feedback: feedback.slice(0, 8),
    };
  }

  private assessPersonaQueryAlignment(
    rows: Array<BuyerPersona & PersonaQuerySet['queries']>,
    productName: string,
    productCategory: string,
    config: QueryGenerationConfig,
  ): { valid: boolean; feedback: string[] } {
    const feedback: string[] = [];
    const forbiddenTerms = this.forbiddenDriftTerms(
      productName,
      productCategory,
    );

    rows.forEach((row, personaIndex) => {
      if (row.googleSearch.length < config.googleSearchCount) {
        feedback.push(
          `Persona ${personaIndex + 1} is missing googleSearch queries.`,
        );
      }
      if (row.openWeb.length < config.openWebCount) {
        feedback.push(
          `Persona ${personaIndex + 1} is missing openWeb queries.`,
        );
      }
      if (row.directories.length < config.directoriesCount) {
        feedback.push(
          `Persona ${personaIndex + 1} is missing directories queries.`,
        );
      }

      const allQueries = [
        ...row.googleSearch,
        ...row.openWeb,
        ...row.directories,
      ];
      allQueries.forEach((query, queryIndex) => {
        const driftTerm = this.firstForbiddenDriftTerm(query, forbiddenTerms);
        if (driftTerm) {
          feedback.push(
            `Persona ${personaIndex + 1} query ${queryIndex + 1} drifts via "${driftTerm}" and must be replaced.`,
          );
        }
      });
    });

    return {
      valid: feedback.length === 0,
      feedback: feedback.slice(0, 10),
    };
  }

  private buildRetryGuidance(feedback: string[]): string {
    if (!feedback.length) return '';
    return `\n\nPrevious attempt issues to fix:\n- ${feedback.join('\n- ')}\nRegenerate from scratch and correct every issue.`;
  }

  private familySpecificFallbackPersonas(
    family: ProductFamily,
    category: string,
    productName: string,
    supplierHint: string,
  ): BuyerPersona[] | null {
    const templates: Partial<Record<ProductFamily, Array<[string, string, string]>>> = {
      cleaning: [
        ['Janitorial Supply Distributor', 'janitorial and sanitation supply distributors', 'resell cleaning and sanitation SKUs to facilities, cleaners, and property operators'],
        ['Commercial Cleaning Contractor', 'commercial cleaning contractor supply buyers', 'buy repeat-use cleaning products for crews across recurring service contracts'],
        ['Facilities Maintenance Supplier', 'facilities maintenance and MRO cleaning suppliers', 'add cleaning consumables to catalogs used by building operations teams'],
        ['Property Operations Buyer', 'property operations cleaning supply buyers', 'standardize cleaning supplies across managed buildings and turnover workflows'],
        ['Cleaning Product Private Label Buyer', 'private label cleaning product buyers', 'source cleaning products for branded janitorial or facility-supply resale'],
      ],
      laundry: [
        ['Laundry Supply Distributor', 'commercial laundry supply distributors', 'stock laundry products for laundromats, linen services, and wash-and-fold operators'],
        ['Linen Service Supplier', 'linen service supply buyers', 'buy laundry inputs for route-based linen and textile service programs'],
        ['Laundromat Operator', 'multi-location laundromat operators', 'purchase laundry consumables for resale, vending, and back-of-house operations'],
        ['Hospitality Laundry Buyer', 'hospitality laundry operations buyers', 'source laundry supplies for recurring linen turnover and housekeeping workflows'],
        ['Laundry Product Private Label Buyer', 'private label laundry product buyers', 'source laundry products for branded resale programs'],
      ],
      electronics: [
        ['Consumer Electronics Distributor', 'consumer electronics distributors', 'resell electronics accessories and device-adjacent SKUs to retail and B2B accounts'],
        ['Electronics Retail Category Buyer', 'electronics retail category buyers', 'add electronics SKUs to store assortments and seasonal promotions'],
        ['Online Electronics Seller', 'online electronics marketplace sellers', 'test and scale electronics products through marketplace and Shopify channels'],
        ['Electronics Import Trader', 'electronics import export traders', 'move electronics lots across regions where pricing and demand create margin'],
        ['Private Label Electronics Buyer', 'private label electronics sourcing teams', 'source electronics products for branded resale lines'],
      ],
      gaming: [
        ['Gaming Accessories Distributor', 'gaming accessories distributors', 'resell gaming products to game shops, esports venues, and electronics retailers'],
        ['Video Game Retail Buyer', 'video game and console retail buyers', 'buy gaming SKUs for category resets and accessory attach-rate opportunities'],
        ['Esports Venue Buyer', 'esports and arcade operations buyers', 'purchase gaming equipment and accessories for venue operations and resale'],
        ['Online Gaming Seller', 'online gaming marketplace sellers', 'test gaming products through marketplace listings and gamer communities'],
        ['Gaming Import Trader', 'gaming product import export traders', 'source gaming lots around demand spikes, launches, and seasonal promotions'],
      ],
      footwear: [
        ['Footwear Distributor', 'footwear distributors', 'resell shoes, boots, and footwear SKUs to retail and work channels'],
        ['Shoe Retail Buyer', 'shoe and footwear retail category buyers', 'buy footwear assortments for store shelves and seasonal merchandising'],
        ['Safety Footwear Supplier', 'safety footwear and work boot suppliers', 'serve industrial, contractor, and uniform accounts with footwear products'],
        ['Online Footwear Seller', 'online footwear marketplace sellers', 'test footwear SKUs online before scaling wholesale reorders'],
        ['Private Label Footwear Buyer', 'private label footwear sourcing teams', 'source footwear for branded resale programs'],
      ],
      sports: [
        ['Sporting Goods Distributor', 'sporting goods distributors', 'resell sports and fitness products to gyms, clubs, schools, and retailers'],
        ['Fitness Retail Buyer', 'fitness and athletic retail category buyers', 'buy sports products for seasonal assortments and training demand'],
        ['Team and Club Supplier', 'team sports and club equipment suppliers', 'source sports products for teams, leagues, and recreation programs'],
        ['Outdoor Recreation Buyer', 'outdoor recreation retail buyers', 'add sports and outdoor SKUs for seasonal demand'],
        ['Sports Marketplace Seller', 'online sports marketplace sellers', 'test sports products through online listings and reorder around sell-through'],
      ],
      home_kitchen: [
        ['Housewares Distributor', 'home and kitchen housewares distributors', 'resell kitchen and housewares products to retail and food-adjacent accounts'],
        ['Kitchen Retail Buyer', 'kitchenware retail category buyers', 'buy kitchen products for shelf assortments and seasonal promotions'],
        ['Restaurant Supply Buyer', 'restaurant and foodservice kitchen supply buyers', 'source kitchen products used by commercial kitchens and hospitality accounts'],
        ['Online Housewares Seller', 'online home and kitchen sellers', 'test kitchen products through marketplace and Shopify channels'],
        ['Private Label Kitchenware Buyer', 'private label kitchenware sourcing teams', 'source kitchen products for branded resale lines'],
      ],
      bedding: [
        ['Bedding Distributor', 'bedding and bath textile distributors', 'resell bedding products to retailers, hospitality, and institutional accounts'],
        ['Home Textiles Retail Buyer', 'home textiles retail category buyers', 'buy bedding SKUs for seasonal assortments and core replenishment'],
        ['Hospitality Linen Buyer', 'hotel bedding and linen procurement buyers', 'source bedding products for property refreshes and replacement cycles'],
        ['Institutional Bedding Buyer', 'institutional bedding procurement programs', 'purchase bedding products through contract and approved-vendor cycles'],
        ['Private Label Bedding Buyer', 'private label bedding sourcing teams', 'source bedding products for branded resale lines'],
      ],
      office: [
        ['Office Supply Distributor', 'office supply distributors', 'resell office products to corporate, education, and small-business accounts'],
        ['Stationery Retail Buyer', 'stationery and office retail buyers', 'buy office SKUs for store assortments and recurring replenishment'],
        ['Corporate Office Procurement', 'corporate office supply procurement teams', 'standardize office products across locations and departments'],
        ['Education Supply Buyer', 'education office supply procurement buyers', 'source classroom and administrative office products on budget cycles'],
        ['Office Product Marketplace Seller', 'online office product sellers', 'test office SKUs online and reorder around demand signals'],
      ],
      small_appliances: [
        ['Small Appliance Distributor', 'small appliance distributors', 'resell appliance SKUs to home, kitchen, and hospitality retail channels'],
        ['Appliance Retail Buyer', 'home appliance retail category buyers', 'buy small appliances for seasonal promotions and core assortments'],
        ['Hospitality Appliance Buyer', 'hospitality small appliance procurement buyers', 'source small appliances for guest rooms, kitchens, and property operations'],
        ['Online Appliance Seller', 'online small appliance marketplace sellers', 'test small appliance SKUs online before scaling wholesale buys'],
        ['Private Label Appliance Buyer', 'private label small appliance sourcing teams', 'source appliances for branded resale lines'],
      ],
      healthcare: [
        ['Healthcare Supply Distributor', 'healthcare supply distributors', 'resell healthcare products to clinics, care providers, and institutions'],
        ['Clinic Operations Buyer', 'clinic and medical office supply buyers', 'purchase healthcare supplies for recurring patient-facing operations'],
        ['Institutional Healthcare Buyer', 'institutional healthcare procurement teams', 'source healthcare products through approved-vendor cycles'],
        ['Wellness Retail Buyer', 'health and wellness retail category buyers', 'buy healthcare-adjacent SKUs for retail assortments'],
        ['Healthcare Product Private Label Buyer', 'private label healthcare product buyers', 'source healthcare products for compliant branded resale'],
      ],
      beauty: [
        ['Beauty Supply Distributor', 'beauty and salon supply distributors', 'resell beauty products to salons, spas, and specialty retailers'],
        ['Salon Supply Buyer', 'salon and spa supply buyers', 'purchase beauty products for service workflows and retail shelves'],
        ['Beauty Retail Category Buyer', 'beauty retail category buyers', 'buy beauty SKUs for assortment refreshes and seasonal demand'],
        ['Online Beauty Seller', 'online beauty marketplace sellers', 'test beauty products online and scale around sell-through'],
        ['Private Label Beauty Buyer', 'private label beauty product buyers', 'source beauty products for branded resale programs'],
      ],
      automotive: [
        ['Auto Parts Distributor', 'automotive parts and accessory distributors', 'resell automotive SKUs to repair shops, fleets, and retailers'],
        ['Garage Supply Buyer', 'mechanic and garage supply buyers', 'purchase automotive products for recurring repair and detailing workflows'],
        ['Fleet Maintenance Buyer', 'fleet maintenance procurement buyers', 'source automotive products for vehicle upkeep programs'],
        ['Auto Retail Category Buyer', 'automotive retail category buyers', 'buy automotive SKUs for store assortments and promotions'],
        ['Automotive Import Trader', 'automotive product import export traders', 'move automotive lots across channels where demand and pricing align'],
      ],
      food_beverage: [
        ['Foodservice Distributor', 'foodservice distributors', 'resell food and beverage SKUs to restaurants, cafes, and caterers'],
        ['Grocery Category Buyer', 'grocery and specialty food retail buyers', 'buy food and beverage products for shelves and seasonal promotions'],
        ['Cafe and Restaurant Buyer', 'cafe and restaurant purchasing buyers', 'source food and beverage products for recurring menu or pantry demand'],
        ['Online Grocery Seller', 'online food and beverage sellers', 'test packaged food or beverage SKUs online before scaling wholesale buys'],
        ['Private Label Food Buyer', 'private label food and beverage sourcing teams', 'source food products for branded resale programs'],
      ],
      toys: [
        ['Toy Distributor', 'toy and children product distributors', 'resell toy SKUs to retailers, education channels, and gift shops'],
        ['Toy Retail Buyer', 'toy retail category buyers', 'buy toy products for seasonal shelf resets and holiday demand'],
        ['Education Toy Buyer', 'educational toy procurement buyers', 'source toys and learning products for schools and programs'],
        ['Online Toy Seller', 'online toy marketplace sellers', 'test toy SKUs online before scaling replenishment'],
        ['Gift and Toy Wholesaler', 'gift and toy wholesale buyers', 'source toys for boutique, seasonal, and impulse-gift channels'],
      ],
      furniture: [
        ['Furniture Distributor', 'furniture distributors', 'resell furniture SKUs to retail, office, hospitality, and institutional channels'],
        ['Furniture Retail Buyer', 'furniture retail category buyers', 'buy furniture products for showroom and e-commerce assortments'],
        ['Office Furniture Buyer', 'office furniture procurement buyers', 'source furniture for workplace fit-outs and replacement cycles'],
        ['Hospitality Furniture Buyer', 'hospitality furniture procurement buyers', 'purchase furniture for property refreshes and guest-facing spaces'],
        ['Online Furniture Seller', 'online furniture marketplace sellers', 'test furniture SKUs online and reorder around sell-through'],
      ],
      industrial: [
        ['Industrial Supply House', 'industrial supply houses', 'resell tools, hardware, and MRO SKUs to trades and facilities accounts'],
        ['Contractor Supply Distributor', 'contractor and construction supply distributors', 'source industrial products for jobsite and trade customers'],
        ['MRO Procurement Buyer', 'industrial MRO procurement buyers', 'purchase industrial products for maintenance and operations programs'],
        ['Hardware Retail Buyer', 'hardware retail category buyers', 'buy tool and hardware SKUs for counter sales and contractor demand'],
        ['Tool Import Trader', 'tool and hardware import export traders', 'move industrial lots across reseller channels'],
      ],
      software: [
        ['Software Channel Partner', 'software resellers and channel partners', 'resell software through partner and implementation channels'],
        ['Systems Integrator', 'systems integrators and implementation consultancies', 'buy or resell software inside client projects'],
        ['Managed Service Provider', 'managed service providers and MSPs', 'package software into recurring client service offerings'],
        ['Enterprise Software Procurement', 'enterprise software procurement teams', 'purchase software through vendor consolidation and budget cycles'],
        ['Agency Software Reseller', 'agency and consulting software resellers', 'bundle software with client delivery workflows'],
      ],
      services: [
        ['Agency Services Buyer', 'agency and consulting service buyers', 'purchase services that extend client delivery capacity'],
        ['Enterprise Operations Buyer', 'enterprise operations service procurement teams', 'source services through approved-vendor and budget cycles'],
        ['Channel Services Partner', 'service reseller and channel partners', 'resell or bundle services into client engagements'],
        ['Outsourced Operations Buyer', 'outsourced operations service buyers', 'buy recurring services for internal operating needs'],
        ['Implementation Partner', 'implementation and professional services partners', 'source services that support project delivery and client onboarding'],
      ],
    };

    const rows = templates[family];
    if (!rows) return null;

    return rows.map(([name, businessType, useCase], index) => ({
      id: `persona_${String(index + 1).padStart(3, '0')}`,
      name,
      businessType: this.categoryBusinessType(category, businessType),
      reasoning: `${name} buyers consider ${productName}${supplierHint} because they ${useCase}. The buying decision centers on wholesale margin, MOQ fit, product-category relevance, and reliable replenishment.`,
    }));
  }

  private fallbackBuyerPersonas(
    productName: string,
    productCategory: string,
    supplierCompanyName?: string,
    diversityBrief?: PersonaDiversityBrief,
  ): BuyerPersona[] {
    const category = this.inferCategoryContext(productName, productCategory);
    const family = this.detectProductFamily(
      `${productName} ${productCategory}`,
    );
    const supplierHint =
      supplierCompanyName && supplierCompanyName !== 'unknown supplier'
        ? ` for suppliers like ${supplierCompanyName}`
        : '';

    if (diversityBrief?.anchors.length) {
      return diversityBrief.anchors.slice(0, 5).map((anchor, index) => ({
        id: `persona_${String(index + 1).padStart(3, '0')}`,
        name: anchor.label,
        businessType:
          anchor.businessType === 'regional category distributors'
            ? `${category} distributors`
            : anchor.businessType,
        reasoning: `${anchor.label} buyers consider ${productName}${supplierHint} because they ${anchor.buyingMotion}. The active buying trigger is ${anchor.trigger}, while the main switch objection is ${anchor.objection}; outreach should emphasize category fit, MOQ/margin logic, and reorder reliability.`,
      }));
    }

    if (this.isClothingFamily(family)) {
      const operationalUniformProduct = this.isOperationalUniformOrWorkwearProduct(
        productName,
        productCategory,
      );
      if (!operationalUniformProduct) {
        return [
          {
            id: 'persona_001',
            name: 'Apparel Wholesale Distributor',
            businessType: 'apparel wholesale distributors',
            reasoning: `Apparel wholesale distributors buy ${productName} in case-pack volumes for resale to clothing retailers and businesswear accounts${supplierHint}, prioritizing consistent replenishment, margin stability, and size continuity.`,
          },
          {
            id: 'persona_002',
            name: 'Menswear and Womenswear Retail Buyer',
            businessType: 'menswear and womenswear professional clothing retail buyers',
            reasoning: `Menswear and womenswear professional clothing retailers source ${productName} for core dress assortments, balancing minimum order quantities, fit consistency, and repeat sell-through performance.`,
          },
          {
            id: 'persona_003',
            name: 'Independent Boutique Buyer',
            businessType: 'independent apparel boutique buyers',
            reasoning: `Independent apparel boutique buyers source ${productName} for polished businesswear assortments, weighing MOQ, wholesale margin, size runs, and repeat sell-through risk.`,
          },
          {
            id: 'persona_004',
            name: 'Online Professionalwear Operator',
            businessType: 'online professionalwear and Shopify retailers',
            reasoning: `Online professionalwear and Shopify retailers buy ${productName} for always-on catalog inventory, focusing on reorder speed, size curve reliability, and landed-unit economics.`,
          },
          {
            id: 'persona_005',
            name: 'Private Label Shirt Buyer',
            businessType: 'private label shirt buyers',
            reasoning: `Private-label teams source ${productName} as base SKUs for branded resale, prioritizing minimum runs, QC consistency, and margin room after customization.`,
          },
        ];
      }

      return [
        {
          id: 'persona_001',
          name: 'Apparel Wholesale Distributor',
          businessType: 'apparel wholesale distributors',
          reasoning: `Apparel wholesale distributors buy ${productName} in case-pack volumes for resale to clothing retailers and workwear accounts${supplierHint}, prioritizing size continuity, margin stability, and repeat-order reliability.`,
        },
        {
          id: 'persona_002',
          name: 'Uniform and Workwear Retail Buyer',
          businessType: 'uniform and workwear retail buyers',
          reasoning: `Uniform and workwear retailers source ${productName} for apparel assortments where sizing, replenishment cadence, and landed-unit economics shape purchasing decisions.`,
        },
        {
          id: 'persona_003',
          name: 'Workwear Distributor',
          businessType: 'workwear distributors',
          reasoning: `Workwear distributors purchase ${productName} as part of broader PPE/apparel catalogs, with buying criteria around durability, case-pack economics, and contract pricing.`,
        },
        {
          id: 'persona_004',
          name: 'Value Retail Buyer',
          businessType: 'discount clothing retailers',
          reasoning: `Value-focused clothing retailers buy ${productName} in large lots for resale at lower price points, balancing MOQ, size mix, and sell-through risk.`,
        },
        {
          id: 'persona_005',
          name: 'Online Apparel Retailer',
          businessType: 'online apparel and marketplace retailers',
          reasoning: `Online apparel retailers test and replenish ${productName} through marketplace and Shopify channels, focusing on landed cost, size availability, and reorder speed.`,
        },
        {
          id: 'persona_006',
          name: 'Private Label Buyer',
          businessType: 'private label apparel buyers',
          reasoning: `Private-label apparel teams source ${productName} as base garments for branded resale, prioritizing QC consistency, customization readiness, and margin room.`,
        },
      ];
    }

    if (family === 'pets') {
      return [
        {
          id: 'persona_001',
          name: 'Pet Supply Distributor',
          businessType: this.categoryBusinessType(category, 'pet supply distributors'),
          reasoning: `Pet supply distributors buy ${productName} in wholesale lots for resale to pet stores, groomers, kennels, and animal-care accounts${supplierHint}, prioritizing safety, margins, and repeat replenishment.`,
        },
        {
          id: 'persona_002',
          name: 'Pet Retail Category Buyer',
          businessType: this.categoryBusinessType(category, 'pet retail category buyers'),
          reasoning: `Pet retail category buyers source ${productName} for store assortments and seasonal resets, weighing MOQ, shelf fit, packaging quality, and sell-through risk.`,
        },
        {
          id: 'persona_003',
          name: 'Grooming and Kennel Buyer',
          businessType: this.categoryBusinessType(category, 'grooming and kennel supply buyers'),
          reasoning: `Grooming salons and kennel operators purchase ${productName} for recurring animal-care workflows, where product safety, storage fit, and reorder reliability matter.`,
        },
        {
          id: 'persona_004',
          name: 'Online Pet Supply Retailer',
          businessType: this.categoryBusinessType(category, 'online pet supply retailers'),
          reasoning: `Online pet retailers test and scale ${productName} through marketplace and Shopify channels, focusing on landed cost, replenishment speed, and pet-category demand.`,
        },
        {
          id: 'persona_005',
          name: 'Private Label Pet Product Buyer',
          businessType: this.categoryBusinessType(category, 'private label pet product buyers'),
          reasoning: `Private-label pet product teams source ${productName} for branded resale, evaluating packaging readiness, safety claims, consistency, and wholesale margin room.`,
        },
      ];
    }

    if (family === 'farming') {
      if (this.isLivestockFeedOrMineralProduct(productName, productCategory)) {
        return [
          {
            id: 'persona_001',
            name: 'Livestock Feed Distributor',
            businessType: this.categoryBusinessType(category, 'livestock feed and farm supply distributors'),
            reasoning: `Livestock feed distributors buy ${productName} for resale to cattle, equine, goat, sheep, and ranch accounts${supplierHint}, prioritizing animal-use fit, pack size, landed cost, and dependable replenishment.`,
          },
          {
            id: 'persona_002',
            name: 'Farm and Ranch Supply Dealer',
            businessType: this.categoryBusinessType(category, 'farm and ranch supply dealers'),
            reasoning: `Farm and ranch supply dealers source ${productName} for rural retail customers managing livestock and pasture operations, weighing seasonal demand, MOQ, storage, and reorder reliability.`,
          },
          {
            id: 'persona_003',
            name: 'Agricultural Co-op Feed Buyer',
            businessType: this.categoryBusinessType(category, 'agricultural co-op feed buyers'),
            reasoning: `Agricultural co-op feed buyers aggregate member demand for ${productName}, focusing on livestock relevance, regional availability, landed cost, and vendor fill-rate consistency.`,
          },
          {
            id: 'persona_004',
            name: 'Pet and Farm Animal Supply Retailer',
            businessType: this.categoryBusinessType(category, 'pet stores and farm animal supply retailers'),
            reasoning: `Pet stores and farm animal supply retailers buy ${productName} for customers caring for pets, horses, goats, sheep, and hobby-farm animals, focusing on animal safety, shelf fit, and repeat replenishment.`,
          },
          {
            id: 'persona_005',
            name: 'Pet Supply Distributor',
            businessType: this.categoryBusinessType(category, 'pet supply distributors for animal mineral products'),
            reasoning: `Pet supply distributors add ${productName} when it fits animal-care assortments for independent pet stores and rural retailers, evaluating safety positioning, packaging, landed cost, and reorder reliability.`,
          },
          {
            id: 'persona_006',
            name: 'Rural Retail Category Buyer',
            businessType: this.categoryBusinessType(category, 'rural farm retail category buyers'),
            reasoning: `Rural farm retail buyers add ${productName} when it supports livestock owners, hobby farms, and ranch customers, balancing shelf fit, case economics, and repeat seasonal demand.`,
          },
        ];
      }

      return [
        {
          id: 'persona_001',
          name: 'Farm and Ranch Supply Dealer',
          businessType: this.categoryBusinessType(category, 'farm and ranch supply dealers'),
          reasoning: `Farm and ranch supply dealers buy ${productName} for resale to growers, livestock operators, and rural property accounts${supplierHint}, prioritizing seasonal availability and reliable replenishment.`,
        },
        {
          id: 'persona_002',
          name: 'Agricultural Co-op Buyer',
          businessType: this.categoryBusinessType(category, 'agricultural co-op procurement buyers'),
          reasoning: `Agricultural co-op buyers aggregate member demand for ${productName}, weighing landed cost, seasonal timing, pack size, and vendor fill-rate consistency.`,
        },
        {
          id: 'persona_003',
          name: 'Garden and Greenhouse Distributor',
          businessType: this.categoryBusinessType(category, 'garden center and greenhouse distributors'),
          reasoning: `Garden center and greenhouse distributors source ${productName} for seasonal reseller demand, where specs, storage constraints, and reorder timing shape purchasing.`,
        },
        {
          id: 'persona_004',
          name: 'Livestock Supply Buyer',
          businessType: this.categoryBusinessType(category, 'livestock and barn supply buyers'),
          reasoning: `Livestock and barn supply buyers purchase ${productName} for farm operations and rural retail channels, focusing on durability, safety, and practical case-pack economics.`,
        },
        {
          id: 'persona_005',
          name: 'Farm Equipment Dealer',
          businessType: this.categoryBusinessType(category, 'farm equipment and irrigation dealers'),
          reasoning: `Farm equipment and irrigation dealers add ${productName} when it complements grower accounts, seasonal projects, or recurring agricultural supply demand.`,
        },
      ];
    }

    const familyFallback = this.familySpecificFallbackPersonas(
      family,
      category,
      productName,
      supplierHint,
    );
    if (familyFallback) return familyFallback;

    return [
      {
        id: 'persona_001',
        name: 'Regional Distributor',
        businessType: `${category} distributors`,
        reasoning: `Regional distributors source ${productName} in bulk to serve mixed reseller accounts${supplierHint}, with emphasis on MOQ efficiency and fast restock velocity.`,
      },
      {
        id: 'persona_002',
        name: 'Specialty Wholesaler',
        businessType: `${category} wholesalers`,
        reasoning: `Specialty wholesalers buy ${productName} for downstream dealer/reseller channels, evaluating SKU turn, gross margin, and vendor fill-rate consistency.`,
      },
      {
        id: 'persona_003',
        name: 'Institutional Program Buyer',
        businessType: `${category} institutional procurement`,
        reasoning: `Institutional procurement teams buy ${productName} on contract cycles, with objections centered on compliance specs, bid pricing, and predictable replenishment.`,
      },
      {
        id: 'persona_004',
        name: 'Private Label Program',
        businessType: `${category} private label sourcing`,
        reasoning: `Private-label programs source ${productName} for branded resale assortments, prioritizing customization readiness, lot consistency, and target margin structure.`,
      },
      {
        id: 'persona_005',
        name: 'Import Export Trader',
        businessType: `${category} import export traders`,
        reasoning: `Import/export traders purchase ${productName} in container-scale lots for redistribution, where pricing swings, lead times, and demand seasonality drive purchasing decisions.`,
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
    const location =
      region.split(',')[0]?.trim().toLowerCase() || region.trim().toLowerCase();
    const locationWords = location.split(/\s+/).filter(Boolean);
    const regionWords = region
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter(Boolean);
    const productWords = productName
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 2);
    const bannedMaps = new Set([
      'buyer',
      'buyers',
      'wholesale',
      'purchasing',
      'procurement',
      'bulk',
    ]);
    const words = clean.split(/\s+/).filter(Boolean);

    if (sourceType === QuerySourceType.GOOGLE_SEARCH) {
      const kept = words.filter(
        (w) =>
          !bannedMaps.has(w) &&
          !locationWords.includes(w),
      );
      const queryWords = this.dedupeWords(kept).slice(
        0,
        Math.max(2, 7 - Math.max(locationWords.length, 1)),
      );
      while (queryWords.length + Math.max(locationWords.length, 1) < 3) {
        queryWords.push('suppliers');
      }
      const finalWords = this.dedupeWords([
        ...queryWords,
        ...(locationWords.length ? locationWords : ['canada']),
      ]).slice(0, 7);
      return this.trimDanglingQueryWords(finalWords.join(' '));
    }

    if (sourceType === QuerySourceType.OPEN_WEB) {
      const out = this.dedupeWords([...words]);
      const existing = new Set(out);
      for (const rw of regionWords) {
        if (!existing.has(rw)) {
          out.push(rw);
          existing.add(rw);
        }
      }
      while (out.length < 5) {
        out.push('supplier');
      }
      return this.trimDanglingQueryWords(
        this.dedupeWords(out).slice(0, 10).join(' '),
      );
    }

    const regionAllWords = region
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter(Boolean);
    const directoryWords = this.dedupeWords(
      words.filter(
        (w) =>
          !regionAllWords.includes(w) &&
          !locationWords.includes(w) &&
          !productWords.includes(w),
      ),
    );
    while (directoryWords.length < 2) {
      directoryWords.push('supplier');
    }
    return this.trimDanglingQueryWords(
      this.dedupeWords(directoryWords).slice(0, 4).join(' '),
    );
  }

  private fallbackQueriesForPersona(
    persona: BuyerPersona,
    productName: string,
    region: string,
    config: QueryGenerationConfig,
    productCategory = '',
  ): PersonaQuerySet {
    const categoryPhrase = (persona.businessType || persona.name)
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const categoryOptions = this.optimizedCategoryOptions(
      productName,
      productCategory,
    ).map((category) =>
      category
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim(),
    );
    const categorySearchPhrases = this.normalize(
      categoryOptions.filter(Boolean),
      3,
    );
    const productConcept = this.productConceptPhrase(
      productName,
      productCategory,
    );
    const productCategoryPhrases = this.productCategoryQueryPhrases(
      productName,
      productCategory,
    );

    const googleSearch = [
      ...productCategoryPhrases.map((phrase) => `${phrase} suppliers ${region}`),
      ...productCategoryPhrases.map((phrase) => `${phrase} distributors ${region}`),
      `${productConcept} ${categoryPhrase} ${region}`,
      `${productConcept} ${categoryPhrase} companies ${region}`,
      `${categoryPhrase} ${region}`,
      `${categoryPhrase} companies ${region}`,
      `${categoryPhrase} distributors ${region}`,
      `${categoryPhrase} suppliers ${region}`,
      `${categoryPhrase} wholesale ${region}`,
      `${categoryPhrase} vendors ${region}`,
      ...categorySearchPhrases.map((category) => `${category} suppliers ${region}`),
      ...categorySearchPhrases.map((category) => `${category} distributors ${region}`),
    ];
    const openWeb = [
      `${productConcept} ${categoryPhrase} ${region}`,
      ...productCategoryPhrases.map((phrase) => `${phrase} wholesale ${region}`),
      `${categoryPhrase} supplier ${region}`,
      `${categoryPhrase} bulk supplier ${region}`,
      `${categoryPhrase} distributor network ${region}`,
      `${categoryPhrase} b2b sourcing ${region}`,
      ...categorySearchPhrases.map((category) => `${productName} ${category} wholesale ${region}`),
    ];
    const directories = [
      ...productCategoryPhrases.map((phrase) => `${phrase} suppliers`),
      ...productCategoryPhrases.map((phrase) => `${phrase} distributors`),
      `${categoryPhrase}`,
      `${categoryPhrase} suppliers`,
      `${categoryPhrase} distributors`,
      `${categoryPhrase} wholesale`,
      ...categorySearchPhrases.map((category) => `${category} suppliers`),
      ...categorySearchPhrases.map((category) => `${category} distributors`),
    ];

    return {
      id: persona.id,
      queries: {
        googleSearch: this.normalize(
          googleSearch.map((q) =>
            this.sanitizeQueryBySource(
              QuerySourceType.GOOGLE_SEARCH,
              q,
              region,
              persona,
              productName,
            ),
          ),
          config.googleSearchCount,
        ).slice(0, config.googleSearchCount),
        openWeb: this.normalize(
          openWeb.map((q) =>
            this.sanitizeQueryBySource(
              QuerySourceType.OPEN_WEB,
              q,
              region,
              persona,
              productName,
            ),
          ),
          config.openWebCount,
        ).slice(0, config.openWebCount),
        directories: this.normalize(
          directories.map((q) =>
            this.sanitizeQueryBySource(
              QuerySourceType.DIRECTORIES,
              q,
              region,
              persona,
              productName,
            ),
          ),
          config.directoriesCount,
        ).slice(0, config.directoriesCount),
      },
    };
  }

  private resolveQueryGenerationConfig(
    mode: QueryGenerationMode = 'standard',
  ): QueryGenerationConfig {
    if (mode === 'extended') {
      return {
        googleSearchCount: 3,
        openWebCount: 2,
        directoriesCount: 2,
      };
    }

    return {
      googleSearchCount: 2,
      openWebCount: 1,
      directoriesCount: 1,
    };
  }

  async reasonBuyerPersonas(
    productName: string,
    productCategory: string,
    region: string,
    supplierCompanyName?: string,
  ): Promise<BuyerPersona[]> {
    const normalizedProductName = productName.trim();
    const productCategoryInput = productCategory.trim();
    const normalizedProductCategory = this.inferCategoryContext(
      normalizedProductName,
      productCategoryInput,
    );
    const normalizedRegion = region.trim();
    const normalizedSupplierCompanyName =
      supplierCompanyName?.trim() || 'unknown supplier';
    const diversityBrief = this.buildPersonaDiversityBrief(
      normalizedProductName,
      productCategoryInput,
      normalizedRegion,
      normalizedSupplierCompanyName,
    );
    const fallbackRefined = () =>
      this.refinePersonas(
        this.fallbackBuyerPersonas(
          normalizedProductName,
          productCategoryInput,
          normalizedSupplierCompanyName,
          diversityBrief,
        ),
        normalizedProductName,
        productCategoryInput,
      );

    if (!this.client) {
      return fallbackRefined();
    }

    const cacheKey = this.buildPersonaCacheKey(
      normalizedProductName,
      productCategoryInput,
      normalizedRegion,
      normalizedSupplierCompanyName,
    );
    const cached = this.getCachedPersonas(cacheKey);
    if (cached) return cached;

    const inFlight = this.inFlightPersonaResults.get(cacheKey);
    if (inFlight) return inFlight;

    if (this.personaRateLimitOpenUntil > Date.now()) {
      const fallback = fallbackRefined();
      this.setCachedPersonas(
        cacheKey,
        fallback,
        Math.min(60_000, this.personaRateLimitCooldownMs),
      );
      this.logger.warn(
        'Persona AI cooldown active after recent rate limit; returning fallback personas.',
      );
      return fallback;
    }

    const targetPersonaCount = 4;

    const baseUserPrompt = `Generate ${targetPersonaCount} distinct wholesale buyer personas and the full wholesale query plan.

Product: ${normalizedProductName}
Product Category: ${normalizedProductCategory}
${this.formatCategoryOptionsLine(normalizedProductName, productCategoryInput)}
Inferred Category Context: ${this.inferCategoryContext(normalizedProductName, productCategoryInput)}
Target Region: ${normalizedRegion}
  Supplier Company: ${normalizedSupplierCompanyName}
Price tier: unknown
Minimum order quantity: unknown

${this.formatPersonaDiversityBrief(diversityBrief)}

Product accuracy requirements:
- Build personas around concrete buyers for ${normalizedProductName}, not generic wholesale channels.
- Persona names must be concise buyer-channel labels from the same product family as ${normalizedProductName}. The name, business_type, reasoning, and queries must describe the same buyer channel.
- Do not reuse labels from another product family. For example, sports products need sports/fitness/team/outdoor buyer labels, not clothing, hospitality, cleaning, pet, farming, or industrial labels unless the product/category explicitly belongs there.
- Treat comma-separated categories as separate context clues for understanding the product. Do not concatenate them, and do not discard coherent secondary categories when they clarify the buyer channel.
- First decide who would realistically buy ${normalizedProductName} in bulk wholesale, then exclude verticals that merely use broad business supplies but would not stock, resell, distribute, or repeatedly purchase this exact product category.
- Each persona reasoning must name ${normalizedProductName} or a close category synonym and include a specific purchase/use case, buying trigger, and disqualifying objection.
- If an archetype is not a plausible buyer for ${normalizedProductName}, skip it and choose a more product-specific channel.
- Do not include food, healthcare, hospitality, school, gift, lifestyle, or generic retail personas unless the product/category directly belongs in that vertical and the reasoning explains the direct purchase path.
- Reject adjacent service industries unless the persona is explicitly a wholesale/category buyer for ${normalizedProductName}. A company that merely operates in another service vertical is not enough.

Use the system prompt's exact JSON fields.`;

    const pending = (async (): Promise<BuyerPersona[]> => {
      try {
        let retryGuidance = '';

        for (
          let attempt = 1;
          attempt <= this.generationAlignmentMaxAttempts;
          attempt += 1
        ) {
          const text = await this.generateTextWithSystem(
            SYSTEM_PROMPT,
            `${baseUserPrompt}${retryGuidance}`,
            3000,
            this.personaTimeoutMs,
            this.personaRetryMaxAttempts,
            0.58,
            { cache: false },
          );
          const parsed = this.parseModelJson<{
            buyer_personas?: Array<Record<string, unknown>>;
            personas?: Array<Record<string, unknown>>;
          }>(text);
          const rawPersonas = Array.isArray(parsed.buyer_personas)
            ? parsed.buyer_personas
            : Array.isArray(parsed.personas)
              ? parsed.personas
              : [];
          const personas = rawPersonas
            .map((item, index) => this.personaFromWholesaleRow(item, index))
            .filter((item): item is BuyerPersona => !!item);

          const refined = this.refinePersonas(
            personas,
            normalizedProductName,
            productCategoryInput,
          );
          const capped = refined.slice(0, 12);
          const assessment = this.assessPersonaAlignment(
            capped,
            normalizedProductName,
            productCategoryInput,
          );

          if (capped.length >= 2 && assessment.valid) {
            this.setCachedPersonas(cacheKey, capped);
            return capped;
          }

          retryGuidance = this.buildRetryGuidance(assessment.feedback);
          this.logger.warn(
            `Persona alignment failed on attempt ${attempt}/${this.generationAlignmentMaxAttempts}; retrying with corrective guidance.`,
          );
        }

        const fallback = fallbackRefined();
        this.setCachedPersonas(cacheKey, fallback, 30_000);
        return fallback;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const messageLower = message.toLowerCase();
        const status = this.errorStatusCode(err);
        const rateLimited =
          status === 429 ||
          messageLower.includes('rate limit') ||
          messageLower.includes('429');

        if (rateLimited) {
          this.personaRateLimitOpenUntil =
            Date.now() + this.personaRateLimitCooldownMs;
          this.logger.warn(
            `Persona AI rate limited; enabling cooldown for ${this.personaRateLimitCooldownMs}ms.`,
          );
        }

        this.logger.error(`AI persona reasoning failed: ${message}`);
        const fallback = fallbackRefined();
        this.setCachedPersonas(
          cacheKey,
          fallback,
          rateLimited
            ? Math.min(60_000, this.personaRateLimitCooldownMs)
            : 30_000,
        );
        return fallback;
      }
    })();

    this.inFlightPersonaResults.set(cacheKey, pending);
    try {
      return await pending;
    } finally {
      this.inFlightPersonaResults.delete(cacheKey);
    }
  }

  async generateQueriesForPersonas(
    productName: string,
    productCategory: string,
    region: string,
    personas: BuyerPersona[],
    mode: QueryGenerationMode = 'standard',
    supplierCompanyName?: string,
  ): Promise<PersonaQuerySet[]> {
    return (
      await this.generateQueriesForPersonasWithPlan(
        productName,
        productCategory,
        region,
        personas,
        mode,
        supplierCompanyName,
      )
    ).querySets;
  }

  async generateQueriesForPersonasWithPlan(
    productName: string,
    productCategory: string,
    region: string,
    personas: BuyerPersona[],
    mode: QueryGenerationMode = 'standard',
    supplierCompanyName?: string,
  ): Promise<PersonaQuerySetPlan> {
    const config = this.resolveQueryGenerationConfig(mode);
    const productCategoryInput = productCategory.trim();
    const normalizedCategory = this.inferCategoryContext(
      productName,
      productCategoryInput,
    );
    const supplierContext = supplierCompanyName?.trim() || 'unknown supplier';
    const diversityBrief = this.buildPersonaDiversityBrief(
      productName,
      productCategoryInput,
      region,
      supplierContext,
    );
    if (!personas.length) {
      return {
        querySets: [],
        apolloFilters: null,
        icpScoringRubric: [],
        coldEmailTemplate: null,
        coldEmailPersona: null,
      };
    }

    const fallbackPlan = (): PersonaQuerySetPlan => ({
      querySets: personas.map((persona) =>
        this.fallbackQueriesForPersona(
          persona,
          productName,
          region,
          config,
          productCategory,
        ),
      ),
      apolloFilters: null,
      icpScoringRubric: [],
      coldEmailTemplate: null,
      coldEmailPersona: personas[0]?.businessType ?? personas[0]?.name ?? null,
    });

    if (!this.client) {
      return fallbackPlan();
    }

    const baseUserPrompt = `Product: ${productName}
Product Category: ${normalizedCategory}
${this.formatCategoryOptionsLine(productName, productCategoryInput)}
Region: ${region}
  Supplier Company: ${supplierContext}
Personas: ${JSON.stringify(personas)}
Price tier: unknown
Minimum order quantity: unknown

${this.formatPersonaDiversityBrief(diversityBrief)}

Product accuracy requirements:
- Queries must find businesses relevant to the cohesive product concept "${normalizedCategory}", not just broad category companies.
- If multiple category options were provided, use them as separate context clues. Do not paste them together; combine a category with the product only when it creates a natural buyer-channel query.
- Preserve meaningful product terms from "${productName}" unless a tighter synonym is clearly more searchable and still describes the same product.
- Open-web queries should include the product/category terms plus the persona buyer type and region.
- Directory queries should use product-specific category labels where the directory supports keyword matching.
- Do not broaden queries into unrelated service verticals. Keep every query anchored to buyers that stock, resell, distribute, outfit, or repeatedly procure ${productName} or the exact ${normalizedCategory} category.

Generate the complete wholesale JSON object required by the system prompt.`;

    try {
      let retryGuidance = '';

      for (
        let attempt = 1;
        attempt <= this.generationAlignmentMaxAttempts;
        attempt += 1
      ) {
        const text = await this.generateTextWithSystem(
          SYSTEM_PROMPT,
          `${baseUserPrompt}${retryGuidance}`,
          this.textMaxTokens,
          this.personaTimeoutMs,
          undefined,
          0.45,
          { cache: false },
        );
        const parsed = this.parseModelJson<Record<string, unknown>>(text);
        const plan = this.normalizeWholesaleQueryPlan(
          parsed,
          personas,
          productName,
          region,
          config,
          productCategoryInput,
        );
        const candidate = plan.querySets.map((row) => ({
          id: row.id,
          name: personas.find((persona) => persona.id === row.id)?.name ?? row.id,
          businessType:
            personas.find((persona) => persona.id === row.id)?.businessType ??
            row.id,
          reasoning:
            personas.find((persona) => persona.id === row.id)?.reasoning ?? '',
          googleSearch: row.queries.googleSearch,
          openWeb: row.queries.openWeb,
          directories: row.queries.directories,
        }));

        const assessment = this.assessPersonaQueryAlignment(
          candidate,
          productName,
          productCategoryInput,
          config,
        );
        if (assessment.valid) {
          return plan;
        }

        this.logger.warn(
          `Query generation alignment failed on attempt ${attempt}/${this.generationAlignmentMaxAttempts}; retrying with corrective guidance.`,
        );
        retryGuidance = this.buildRetryGuidance(assessment.feedback);
      }

      throw new Error(
        'Unable to align generated queries with product context after retry loop.',
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`AI query generation failed: ${message}`);
      return fallbackPlan();
    }
  }

  async generatePersonaQuerySet(
    productName: string,
    productCategory: string,
    region: string,
    mode: QueryGenerationMode = 'standard',
    supplierCompanyName?: string,
  ): Promise<Array<BuyerPersona & PersonaQuerySet['queries']>> {
    const personas = await this.reasonBuyerPersonas(
      productName,
      productCategory,
      region,
      supplierCompanyName,
    );
    const querySets = await this.generateQueriesForPersonas(
      productName,
      productCategory,
      region,
      personas,
      mode,
      supplierCompanyName,
    );
    const queryById = new Map(
      querySets.map((row) => [row.id, row.queries] as const),
    );

    return personas.map((persona) => {
      const fallback = this.fallbackQueriesForPersona(
        persona,
        productName,
        region,
        this.resolveQueryGenerationConfig(mode),
        productCategory,
      );
      const queries = queryById.get(persona.id) ?? fallback.queries;
      return {
        ...persona,
        googleSearch: queries.googleSearch,
        openWeb: queries.openWeb,
        directories: queries.directories,
      };
    });
  }

  private truncateText(
    value: string | null | undefined,
    maxChars: number,
  ): string {
    const normalized = String(value ?? '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!normalized) return '';
    if (normalized.length <= maxChars) return normalized;
    return `${normalized.slice(0, Math.max(1, maxChars - 3)).trim()}...`;
  }

  private normalizeEnrichmentInput(raw: EnrichmentInput): EnrichmentInput {
    const companyName =
      this.truncateText(raw.companyName, 160) || 'Unknown company';
    const descriptionSnippet = this.truncateText(
      raw.descriptionSnippet,
      this.enrichmentBatchConfig.maxContextChars,
    );
    const location = this.truncateText(raw.location, 120);
    const industry = this.truncateText(raw.industry, 120);
    const contactUrl = this.truncateText(raw.contactUrl, 220);
    const employeeCount = Number.isFinite(raw.employeeCount)
      ? Math.max(1, Math.trunc(Number(raw.employeeCount)))
      : undefined;
    const emails = this.normalize(
      (Array.isArray(raw.emails) ? raw.emails : [])
        .map((value) => String(value).trim().toLowerCase())
        .filter((value) => /.+@.+\..+/.test(value)),
      8,
    );

    return {
      companyName,
      descriptionSnippet: descriptionSnippet || undefined,
      location: location || undefined,
      industry: industry || undefined,
      contactUrl: contactUrl || undefined,
      emails,
      employeeCount,
    };
  }

  private enrichmentInputKey(raw: EnrichmentInput): string {
    return [
      raw.companyName.trim().toLowerCase(),
      (raw.location ?? '').trim().toLowerCase(),
      (raw.industry ?? '').trim().toLowerCase(),
      (raw.contactUrl ?? '').trim().toLowerCase(),
      String(raw.employeeCount ?? ''),
      (raw.emails ?? []).join(',').trim().toLowerCase(),
      (raw.descriptionSnippet ?? '').trim().toLowerCase(),
    ].join('||');
  }

  private chunkArray<T>(items: T[], size: number): T[][] {
    const out: T[][] = [];
    for (let i = 0; i < items.length; i += size) {
      out.push(items.slice(i, i + size));
    }
    return out;
  }

  private profileBlockForEnrichment(profile: ProductProfile | null): string {
    if (!profile) {
      return 'No product profile configured; score conservatively.';
    }

    return [
      `Product: ${profile.productName}`,
      `Product category: ${profile.productCategory ?? 'unknown'}`,
      `Description: ${profile.description}`,
      `Target industries: ${profile.targetIndustries.join(', ')}`,
      `Target regions: ${profile.targetRegions.join(', ')}`,
      `Company size: ${profile.targetCompanySize ?? 'any'}`,
      `Fit keywords: ${profile.fitKeywords.join(', ')}`,
    ].join('\n');
  }

  private companiesBlockForEnrichment(raws: EnrichmentInput[]): string {
    return raws
      .map((raw, index) => {
        const context =
          this.truncateText(
            raw.descriptionSnippet,
            this.enrichmentBatchConfig.maxContextChars,
          ) || 'none';
        const location = this.truncateText(raw.location, 120) || 'unknown';
        const industry = this.truncateText(raw.industry, 120) || 'unknown';
        const contacts = this.normalize(
          (raw.emails ?? []).map((v) => String(v)),
          6,
        );
        const contactUrl = this.truncateText(raw.contactUrl, 220) || 'none';
        const salesContactSignals = contacts.filter((email) =>
          /^(sales|partnerships?|bizdev|business|bd|wholesale|distribution|procurement|purchasing|orders?|commercial|hello|info)@/i.test(
            email,
          ),
        ).length;
        return `${index + 1}. companyName=${raw.companyName}\n   location=${location}\n   industry=${industry}\n   employeeCount=${raw.employeeCount ?? 'unknown'}\n   contactUrl=${contactUrl}\n   businessEmails=${contacts.join(', ') || 'none'}\n   salesContactSignals=${salesContactSignals}\n   context=${context}`;
      })
      .join('\n');
  }

  private normalizePoorFitSignals(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    const canonicalized = value
      .map((item) => String(item).trim().toLowerCase())
      .filter((item) => /^[a-z0-9_\-\s]{2,80}$/i.test(item))
      .map((item) => item.replace(/\s+/g, '_'));

    const mapped = canonicalized.map((signal) => {
      if (
        /(seller_only|storefront_only|d2c_only|consumer_storefront)/i.test(
          signal,
        )
      ) {
        return 'seller_only_storefront';
      }
      if (/(own_brand|brand_only|private_brand_only|house_brand_only)/i.test(signal)) {
        return 'own_brand_only';
      }
      if (/(no_wholesale|wholesale_not_offered|retail_only)/i.test(signal)) {
        return 'no_wholesale_program';
      }
      if (
        /(no_reseller|no_distributor|no_procurement|no_buying_channel)/i.test(
          signal,
        )
      ) {
        return 'no_reseller_channel';
      }
      return signal;
    });

    return this.normalize(mapped, 12);
  }

  private fallbackEnrichmentSummary(
    raw: EnrichmentInput,
    reason: string,
  ): string {
    const context = this.truncateText(raw.descriptionSnippet, 220);
    if (!context) {
      return `${reason} ${raw.companyName} requires manual review.`;
    }
    return `${reason} ${raw.companyName} appears relevant to: ${context}`;
  }

  private fallbackEnrichmentResult(
    raw: EnrichmentInput,
    profile: ProductProfile | null,
    reason: string,
    signal: string,
  ): EnrichmentResult {
    const heuristicScore = profile ? this.scoreFit(raw, profile) : 0;
    const poorFitSignals = [signal];
    if (heuristicScore < 40) {
      poorFitSignals.push('low_fit_score');
    }

    return {
      industry: 'unknown',
      summary: this.fallbackEnrichmentSummary(raw, reason),
      score: heuristicScore,
      poorFitSignals,
    };
  }

  private normalizeEnrichmentResult(
    raw: EnrichmentInput,
    row: Record<string, unknown>,
    profile: ProductProfile | null,
  ): EnrichmentResult {
    const modelScoreRaw = Number(row.score);
    const hasModelScore = Number.isFinite(modelScoreRaw);
    const modelScore = Math.min(
      100,
      Math.max(0, hasModelScore ? modelScoreRaw : 0),
    );
    const heuristicScore = profile ? this.scoreFit(raw, profile) : 0;
    const blendedScore = hasModelScore
      ? Math.round(modelScore * 0.65 + heuristicScore * 0.35)
      : heuristicScore;
    const score =
      hasModelScore && heuristicScore < 35 && modelScore >= 45
        ? Math.min(blendedScore, heuristicScore + 18)
        : blendedScore;

    const industryRaw = String(row.industry ?? '').trim();
    const summaryRaw = String(row.summary ?? '').trim();
    const poorFitSignals = this.normalizePoorFitSignals(row.poorFitSignals);

    if (score < 40 && !poorFitSignals.includes('low_fit_score')) {
      poorFitSignals.push('low_fit_score');
    }
    if (
      hasModelScore &&
      heuristicScore >= modelScore + 20 &&
      !poorFitSignals.includes('score_adjusted_by_heuristic')
    ) {
      poorFitSignals.push('score_adjusted_by_heuristic');
    }

    return {
      industry: industryRaw || 'unknown',
      summary:
        summaryRaw ||
        this.fallbackEnrichmentSummary(raw, 'Model returned limited detail.'),
      score,
      poorFitSignals,
    };
  }

  private async enrichChunk(
    raws: EnrichmentInput[],
    profile: ProductProfile | null,
    chunkIndex: number,
    totalChunks: number,
  ): Promise<EnrichmentResult[]> {
    const profileBlock = this.profileBlockForEnrichment(profile);
    const companiesBlock = this.companiesBlockForEnrichment(raws);

    const prompt = `You are a wholesale sales analyst evaluating whether a prospect account is a good fit to carry or distribute a product.

  Your job: give a clear, evidence-based verdict from provided facts. Do not invent facts.

  Return ONLY valid JSON (no markdown) in this shape:
  {"items":[{"index":1,"industry":"short category label","summary":"2-4 sentences","score":0-100,"poorFitSignals":["..."]}]}

  Per company, evaluate these five dimensions (1-5), each with one-sentence rationale:
  1) Channel fit
  2) Category alignment
  3) Volume potential
  4) Operational fit
  5) Strategic value

  Evidence you must explicitly use when present:
  - Company size evidence (employeeCount and size cues in context)
  - Pricing alignment (premium/value/enterprise cues vs product positioning)
  - Industry + keyword overlap with product profile
  - What the company is known for / appears to sell
  - Contactability signals (contact page, sales or business emails)

  Then derive:
  - overall fit tier: Strong / Moderate / Weak / Disqualify
  - top 2 reasons to pursue
  - top 2 risks/caution flags
  - one specific next action
  - unknown fields that most change assessment

  Output mapping rules:
  - score: integer 0-100, mapped from your five-dimension assessment and overall fit tier.
  - summary: concise paragraph that includes fit tier, dimension highlights, pursue/risk points, and next action.
  - poorFitSignals: concise machine-friendly flags (e.g., "channel_mismatch", "category_unknown", "volume_low", "operational_gap", "strategic_limited", "insufficient_data", "seller_only_storefront", "own_brand_only", "no_wholesale_program", "no_reseller_channel").

  Scoring discipline:
  - Return exactly ${raws.length} items.
  - index is 1-based and maps to input order.
  - Do not assign identical scores unless evidence is genuinely identical.
  - If data is too thin for a dimension, mark it as insufficient data in reasoning and include "insufficient_data" in poorFitSignals.
  - Do not default to Moderate as a hedge.
  - Penalize product-family mismatch (e.g., formal/workwear-oriented account for a casual hoodie profile).
  - Score government pages, associations, chambers, foundations, councils, directories, guides, informational product-family pages, and unrelated groups from 0-24 unless there is explicit evidence they buy, stock, resell, distribute, or procure this exact product category.
  - Disqualify unrelated service verticals when the product is physical wholesale merchandise and the prospect does not show direct product/category activity. For apparel/clothing profiles, reject janitorial, cleaning, security, IT, facility-maintenance, or other service companies unless the evidence clearly shows apparel/uniform buying, stocking, resale, distribution, or outfitting.
  - Penalize weak contactability (no contact page and no business/sales emails) as an execution risk.
  - Disqualify seller-only storefronts (shop-now/cart/consumer D2C patterns) unless there is explicit buyer-side channel evidence (dealer, distributor, reseller, procurement, private-label, wholesale account).
  - Disqualify companies that explicitly emphasize only selling their own brand and show no external wholesale buying behavior.
  - Disqualify companies that explicitly state they are retail-only, D2C-only, or do not offer wholesale purchasing programs.
  - Use poorFitSignals such as "government_site", "non_commercial_association_site", or "informational_family_group_site" for those non-commercial results.

  Product profile:
  ${profileBlock}

  Prospect accounts:
  ${companiesBlock}`;

    try {
      const maxTokens = Math.min(
        this.enrichmentBatchConfig.maxTokens,
        Math.max(300, raws.length * 120),
      );
      const text = await this.generateTextWithSystem(
        'You are a strict JSON API. Output JSON only and do not omit rows.',
        prompt,
        maxTokens,
        this.enrichmentBatchConfig.timeoutMs,
      );

      const parsed = this.parseModelJson<{
        items?: Array<Record<string, unknown>>;
      }>(text);
      const indexed = new Map<number, Record<string, unknown>>();
      for (const row of parsed.items ?? []) {
        const index = Number(row.index);
        if (!Number.isFinite(index)) continue;
        indexed.set(Math.trunc(index), row);
      }

      return raws.map((raw, idx) => {
        const row = indexed.get(idx + 1);
        if (!row) {
          this.stats.enrichmentRowsFallback += 1;
          return this.fallbackEnrichmentResult(
            raw,
            profile,
            'Enrichment row missing.',
            'enrichment_row_missing',
          );
        }

        this.stats.enrichmentRowsModelAssisted += 1;
        return this.normalizeEnrichmentResult(raw, row, profile);
      });
    } catch (err) {
      this.stats.enrichmentBatchesFailed += 1;
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(
        `AI enrichment chunk ${chunkIndex}/${totalChunks} failed for ${raws.length} leads: ${message}`,
      );

      return raws.map((raw) => {
        this.stats.enrichmentRowsFallback += 1;
        return this.fallbackEnrichmentResult(
          raw,
          profile,
          'Enrichment failed: model error.',
          'enrichment_error',
        );
      });
    }
  }

  async enrichLeadsBatch(
    raws: EnrichmentInput[],
    profile: ProductProfile | null,
  ): Promise<EnrichmentResult[]> {
    if (!raws.length) return [];

    const normalized = raws.map((raw) => this.normalizeEnrichmentInput(raw));

    if (!this.client) {
      return normalized.map((raw) => {
        this.stats.enrichmentRowsFallback += 1;
        return this.fallbackEnrichmentResult(
          raw,
          profile,
          'Enrichment skipped: configure AI provider.',
          'ai_not_configured',
        );
      });
    }

    const unique: EnrichmentInput[] = [];
    const indexByKey = new Map<string, number>();
    const indexMap: number[] = [];
    for (const raw of normalized) {
      const key = this.enrichmentInputKey(raw);
      const existing = indexByKey.get(key);
      if (existing != null) {
        indexMap.push(existing);
        continue;
      }
      const next = unique.length;
      unique.push(raw);
      indexByKey.set(key, next);
      indexMap.push(next);
    }

    if (unique.length < normalized.length) {
      this.stats.enrichmentRowsDeduplicated +=
        normalized.length - unique.length;
    }

    const chunks = this.chunkArray(
      unique,
      this.enrichmentBatchConfig.batchSize,
    );
    this.stats.enrichmentBatchesRequested += chunks.length;

    const uniqueResults: EnrichmentResult[] = [];
    for (const [i, chunk] of chunks.entries()) {
      const chunkResults = await this.enrichChunk(
        chunk,
        profile,
        i + 1,
        chunks.length,
      );
      uniqueResults.push(...chunkResults);
    }

    return indexMap.map((idx) => {
      const row = uniqueResults[idx];
      return (
        row ??
        this.fallbackEnrichmentResult(
          normalized[idx],
          profile,
          'Enrichment failed: no result.',
          'enrichment_error',
        )
      );
    });
  }

  async enrichLead(
    raw: EnrichmentInput,
    profile: ProductProfile | null,
  ): Promise<EnrichmentResult> {
    const [result] = await this.enrichLeadsBatch([raw], profile);
    return (
      result ??
      this.fallbackEnrichmentResult(
        this.normalizeEnrichmentInput(raw),
        profile,
        'Enrichment failed: no result.',
        'enrichment_error',
      )
    );
  }

  private deriveTemplateFields(lead: EmailDraftInput): {
    specificCategory: string;
    supplierName: string;
    reasons: [string, string, string];
  } {
    const specificCategory =
      lead.industry?.trim() ||
      lead.summary?.trim().split(/[.\n]/, 1)[0]?.trim() ||
      'your market segment';

    const productName = lead.productName?.trim() || 'this product line';
    const details = lead.productDetails;
    const priceLine = details?.pricePerUnit?.trim()
      ? `competitive unit pricing around ${details.pricePerUnit.trim()}`
      : 'competitive wholesale pricing';
    const supplyLine = [
      details?.availableQuantity?.trim()
        ? `${details.availableQuantity.trim()} units available`
        : null,
      details?.minimumOrderQuantity?.trim()
        ? `${details.minimumOrderQuantity.trim()} unit minimum order`
        : null,
      details?.sourcedFrom?.trim()
        ? `sourced from ${details.sourcedFrom.trim()}`
        : null,
    ]
      .filter(Boolean)
      .join(', ');
    const contactSignal =
      lead.emails.length > 0
        ? 'you publish a business contact channel'
        : lead.contactUrl?.trim()
          ? 'you maintain a contact page for supplier conversations'
          : 'your public business profile has enough context for supplier review';
    const reason1 = `Your public profile suggests an existing product match for ${productName} within ${specificCategory}.`;
    const reason2 = lead.location?.trim()
      ? `${lead.location.trim()} gives this outreach a concrete territory for shipping support, availability checks, and replenishment planning.`
      : `This category is typically bought on repeat when it fits resale, operational use, or catalog expansion.`;
    const reason3 = supplyLine
      ? `The current offer combines ${priceLine}, ${supplyLine}, and supplier support for wholesale buying decisions.`
      : `The current offer can support wholesale buyers with ${priceLine}, supplier coordination, and shipping support.`;

    return {
      specificCategory,
      supplierName: 'our supplier network',
      reasons: [reason1, reason2, reason3],
    };
  }

  private renderTemplateDraft(
    lead: EmailDraftInput,
    compliance: EmailComplianceProfile,
    fields: {
      specificCategory: string;
      supplierName: string;
      reasons: [string, string, string];
    },
  ): EmailDraftOutput {
    const targetCompany = lead.companyName.trim();
    const productName = lead.productName?.trim() || 'this line';
    const subject = `Sourced This for ${targetCompany} Specifically`;
    const unsubscribeInstruction =
      compliance.unsubscribeText?.trim() ||
      `Unsubscribe: ${compliance.unsubscribeUrl || compliance.website}`;

    const body = [
      `Hi Team at ${targetCompany},`,
      '',
      `I'll keep this brief -- I noticed ${targetCompany} specializes in ${fields.specificCategory}, and I sourced something I think is worth 60 seconds of your time.`,
      '',
      `${productName} from ${fields.supplierName} is currently available through ${compliance.companyName}, and it fits your profile for a few reasons:`,
      '',
      `-> ${fields.reasons[0]}`,
      `-> ${fields.reasons[1]}`,
      `-> ${fields.reasons[2]}`,
      '',
      'We operate as a one-stop wholesale marketplace -- think Amazon, but built for B2B buyers. Hundreds of suppliers, one account, one relationship.',
      '',
      "Take a look at our full catalogue when you have a moment -- there's a good chance more than one line will be relevant to your buying cycle.",
      '',
      `[View Full Catalogue -> ${compliance.catalogueUrl}]`,
      '',
      "Pricing details are available on request -- just book a quick 15-minute call and I'll walk you through everything, including any current deals on this line.",
      '',
      `[Book a Call -> ${compliance.bookCallUrl}]`,
      '',
      'Looking forward to connecting.',
      '',
      `${compliance.senderName}`,
      `${compliance.senderTitle}`,
      `${compliance.companyName}`,
      `${compliance.postalAddress}`,
      `${compliance.phone} | ${compliance.senderEmail}`,
      `${compliance.website}`,
      '',
      '---',
      '',
      `This commercial electronic message was sent in accordance with Canada's Anti-Spam Legislation (CASL). It was directed to ${targetCompany} based on your publicly available business information and the relevance of our products to your industry.`,
      '',
      unsubscribeInstruction,
    ].join('\n');

    return {
      leadId: lead.leadId,
      subject,
      body,
      recipients: lead.emails,
    };
  }

  async generateEmailDraftsBatch(
    inputs: EmailDraftInput[],
    compliance: EmailComplianceProfile,
  ): Promise<EmailDraftOutput[]> {
    if (!inputs.length) return [];

    const fallback = inputs.map((lead) =>
      this.renderTemplateDraft(
        lead,
        compliance,
        this.deriveTemplateFields(lead),
      ),
    );

    if (!this.client) {
      return fallback;
    }

    const leadBlock = inputs
      .map((lead, i) => {
        const context =
          [lead.summary, lead.industry, lead.location]
            .filter(Boolean)
            .join(' | ') || 'none';
        const productDetails = lead.productDetails
          ? [
              lead.productDetails.pricePerUnit
                ? `pricePerUnit=${lead.productDetails.pricePerUnit}`
                : null,
              lead.productDetails.sourcedFrom
                ? `sourcedFrom=${lead.productDetails.sourcedFrom}`
                : null,
              lead.productDetails.availableQuantity
                ? `availableQuantity=${lead.productDetails.availableQuantity}`
                : null,
              lead.productDetails.minimumOrderQuantity
                ? `minimumOrderQuantity=${lead.productDetails.minimumOrderQuantity}`
                : null,
            ]
              .filter(Boolean)
              .join(' | ')
          : 'none';
        return `${i + 1}. leadId=${lead.leadId}\n   companyName=${lead.companyName}\n   productName=${lead.productName ?? 'unknown'}\n   productCommercialDetails=${productDetails}\n   recipients=${lead.emails.join(', ') || 'none'}\n   context=${context}`;
      })
      .join('\n');

    const userPrompt = `You are preparing fields to fill a fixed outbound email template.
Return ONLY valid JSON in this exact shape:
{"items":[{"leadId":"...","specificCategory":"...","supplierName":"...","reason1":"...","reason2":"...","reason3":"..."}]}

Rules:
- Return exactly ${inputs.length} items, one per leadId in the same order.
- Keep every reason factual and grounded in provided lead context.
- Do not invent numbers, guarantees, certifications, or named customers.
- Each reason must explain why this specific product fits and benefits this company: existing product/category match, competitive pricing, available quantity/MOQ, sourcing context, shipping support, replenishment, or resale/operational use.
- Prefer concrete commercial benefits over generic contactability. Mention competitive pricing and shipping/support when the input allows it.
- Avoid vague claims like "strong interest has been observed" unless the input explicitly supports it.
- If context is sparse, say what evidence is available and why it is enough for a cautious introduction.
- specificCategory should be a concise category/market phrase.
- supplierName should be concise and professional.
- reason1/2/3 each one sentence.
- Output JSON only with no markdown.

Leads:
${leadBlock}`;

    try {
      const text = await this.generateTextWithSystem(
        'You are a strict JSON API. Output JSON only.',
        userPrompt,
        Math.min(this.systemMaxTokens, Math.max(700, inputs.length * 260)),
        this.queryTimeoutMs,
      );
      const parsed = this.parseModelJson<{
        items?: Array<Record<string, unknown>>;
      }>(text);
      const byId = new Map<string, Record<string, unknown>>();
      for (const row of parsed.items ?? []) {
        const leadId = String(row.leadId ?? '').trim();
        if (!leadId) continue;
        byId.set(leadId, row);
      }

      return inputs.map((lead) => {
        const row = byId.get(lead.leadId) ?? {};
        const fallbackFields = this.deriveTemplateFields(lead);
        const specificCategory =
          String(
            row.specificCategory ?? fallbackFields.specificCategory,
          ).trim() || fallbackFields.specificCategory;
        const supplierName =
          String(row.supplierName ?? fallbackFields.supplierName).trim() ||
          fallbackFields.supplierName;
        const reason1 =
          String(row.reason1 ?? fallbackFields.reasons[0]).trim() ||
          fallbackFields.reasons[0];
        const reason2 =
          String(row.reason2 ?? fallbackFields.reasons[1]).trim() ||
          fallbackFields.reasons[1];
        const reason3 =
          String(row.reason3 ?? fallbackFields.reasons[2]).trim() ||
          fallbackFields.reasons[2];

        return this.renderTemplateDraft(lead, compliance, {
          specificCategory,
          supplierName,
          reasons: [reason1, reason2, reason3],
        });
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`AI email draft generation failed: ${message}`);
      return fallback;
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
      const categories = Array.isArray(parsed.categories)
        ? parsed.categories.map(String)
        : [];
      const industries = Array.isArray(parsed.industries)
        ? parsed.industries.map(String)
        : [];
      const keywords = Array.isArray(parsed.keywords)
        ? parsed.keywords.map(String)
        : [];
      const queries = Array.isArray(parsed.queries)
        ? parsed.queries.map(String)
        : [];
      const description = String(parsed.description ?? '').trim();

      const normalized = {
        description:
          description ||
          `${productName.trim()} for business teams looking to improve outcomes.`,
        categories: this.normalize(categories, 6),
        industries: this.normalize(industries, 6),
        keywords: this.normalize(keywords, 8),
        queries: this.normalize(queries, Math.max(1, maxQueries)),
      };

      if (
        this.isClothingFamily(this.detectProductFamily(productName)) &&
        !this.hasApparelSignal([
          description,
          ...normalized.categories,
          ...normalized.industries,
          ...normalized.keywords,
          ...normalized.queries,
        ])
      ) {
        return this.keywordFallback(productName, maxQueries, preferredRegion);
      }

      if (
        this.isClothingFamily(this.detectProductFamily(productName)) &&
        this.hasSoftwareFinanceSignal([
          ...normalized.categories,
          ...normalized.industries,
          ...normalized.keywords,
        ])
      ) {
        return this.keywordFallback(productName, maxQueries, preferredRegion);
      }

      if (
        normalized.industries.length === 0 ||
        normalized.queries.length === 0
      ) {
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
      this.logger.error(`AI targeting generation failed: ${message}`);
      return this.keywordFallback(productName, maxQueries, preferredRegion);
    }
  }

  async suggestProspectDomains(
    query: string,
    maxDomains = 6,
  ): Promise<string[]> {
    const embedded = (
      query.match(/\b[a-z0-9-]+\.(?:com|io|ai|co|net|org|ca)\b/gi) ?? []
    ).map(String);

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
        Array.isArray(parsed.domains)
          ? parsed.domains.map((d) => String(d).toLowerCase())
          : [],
        maxDomains,
      ).filter((d) => /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(d));

      const out = Array.from(new Set([...embedded, ...normalized])).slice(
        0,
        maxDomains,
      );
      return out;
    } catch {
      return Array.from(new Set(embedded)).slice(0, maxDomains);
    }
  }
}
