export type FitBand = 'Strong Fit' | 'Good Fit' | 'Weak Fit' | 'Poor Fit';

export type FundingStage =
  | 'Pre-seed'
  | 'Seed'
  | 'Series A'
  | 'Series B'
  | 'Series C+'
  | 'Public'
  | 'Unknown';

export type HeadcountBand =
  | '1-10'
  | '11-50'
  | '51-200'
  | '201-1000'
  | '1000+'
  | 'unknown';

export type TriggerMode =
  | 'real_time'
  | 'batch'
  | 'scheduled'
  | 'on_demand'
  | 'icp_rescore';

export type WholesaleSignalName =
  | 'business_model'
  | 'partner_page'
  | 'client_facing_language'
  | 'seat_volume_indicators'
  | 'funding_stage';

export type EvidenceSnippet = {
  snippet: string;
  source: string;
  url?: string;
  timestamp?: string;
};

export type KeywordEvidence = {
  term: string;
  matched: string;
  source: string;
  confidence: number;
  snippet?: string;
};

export type TechStackSignal = {
  name: string;
  category: string;
  source: string;
  confidence: number;
};

export type HeadcountSignal = {
  estimate: number;
  source: string;
  confidence: number;
  observedAt: string;
};

export type VerticalSignal = {
  value: string;
  source: string;
  confidence: number;
};

export type FundingSignal = {
  stage: FundingStage;
  source: string;
  confidence: number;
  observedAt: string;
};

export type WholesaleSignal = {
  signal: WholesaleSignalName;
  source: string;
  confidence: number;
  snippet?: string;
};

export type CollectorResult = {
  provider: string;
  consultedAt: string;
  sourceType: string;
  costUnits: number;
  companyNameHints: string[];
  categories: KeywordEvidence[];
  useCases: KeywordEvidence[];
  verticals: VerticalSignal[];
  headcountSignals: HeadcountSignal[];
  techStack: TechStackSignal[];
  wholesaleSignals: WholesaleSignal[];
  fundingSignals: FundingSignal[];
  evidenceSnippets: EvidenceSnippet[];
  intentSignals: string[];
  contacts: Array<{
    address: string;
    canonicalId: string;
    displayName: string | null;
    seniority: 'executive' | 'director' | 'manager' | 'IC';
    timestampReceived: string | null;
    intentSignals: string[];
  }>;
};

export type IcpWeights = {
  product_alignment: number;
  size: number;
  vertical: number;
  wholesale_posture: number;
};

export type IcpConfigShape = {
  version: string;
  product_name: string;
  target_categories: string[];
  use_case_keywords: string[];
  target_verticals: string[];
  headcount_min: number;
  headcount_max: number;
  headcount_ideal_min: number;
  headcount_ideal_max: number;
  competitor_tools: string[];
  compatible_tools: string[];
  wholesale_indicators: string[];
  excluded_domains: string[];
  weights: IcpWeights;
};

export type ScoringContext = {
  icp: IcpConfigShape;
  productRubric?: Array<{ criterion: string; weight: number }>;
  domain: string;
  companyName: string;
  collectors: CollectorResult[];
  conflicts: string[];
};

export type ProviderRunResult =
  | {
      provider: string;
      status: 'ok';
      result: CollectorResult;
      attempts: number;
    }
  | {
      provider: string;
      status: 'failed' | 'circuit_open' | 'budget_exceeded';
      error: string;
      attempts: number;
    };

export type CompanyFitComputation = {
  domain: string;
  company_name: string;
  fit_score: number;
  fit_band: FitBand;
  product_alignment_score: number;
  product_alignment_evidence: string[];
  size_score: number;
  headcount_band: HeadcountBand;
  vertical_score: number;
  vertical_matched: string[];
  wholesale_posture_score: number;
  wholesale_signals: Array<{ signal: WholesaleSignalName; confidence: number }>;
  tech_stack: Array<{
    name: string;
    category: string;
    is_competitor: boolean;
    is_compatible: boolean;
  }>;
  funding_stage: FundingStage;
  contacts_from_company: Array<{
    address: string;
    canonical_id: string;
    display_name: string | null;
    seniority: 'executive' | 'director' | 'manager' | 'IC';
    timestamp_received: string | null;
    intent_signals: string[];
  }>;
  contact_count: number;
  seniority_mix: {
    executive: number;
    director: number;
    manager: number;
    IC: number;
  };
  intent_signals_aggregate: string[];
  score_reasoning: string[];
  score_detractors: string[];
  evidence_snippets: EvidenceSnippet[];
  sources_used: string[];
  confidence: number;
  requires_review: boolean;
  product_alignment_confidence: number;
  wholesale_support_count: number;
};
