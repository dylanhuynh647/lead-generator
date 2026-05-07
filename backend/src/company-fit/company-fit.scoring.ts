import {
  CollectorResult,
  CompanyFitComputation,
  EvidenceSnippet,
  FundingStage,
  ScoringContext,
  WholesaleSignal,
} from './company-fit.types';
import {
  confidenceRound,
  normalizeHeadcountBand,
  scoreBand,
  scoreRound,
} from './company-fit.util';

type EvidenceWithSource = {
  source: string;
  score: number;
};

function normalized(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s/-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function distinctBy<T>(items: T[], keyFn: (item: T) => string): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    const key = keyFn(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function sourceSet(entries: Array<{ source: string }>): Set<string> {
  return new Set(entries.map((entry) => entry.source));
}

function adjustForDataQuality(
  baseScore: number,
  supportingSources: Set<string>,
): number {
  if (baseScore > 0.5 && supportingSources.size < 2) {
    return 0.5;
  }
  return baseScore;
}

function weightedAverage(
  values: Array<{ value: number; weight: number }>,
): number | null {
  if (!values.length) return null;
  const totalWeight = values.reduce((sum, v) => sum + v.weight, 0);
  if (totalWeight <= 0) return null;
  const weighted = values.reduce((sum, v) => sum + v.value * v.weight, 0);
  return weighted / totalWeight;
}

function staleWeight(observedAt: string): number {
  const observed = new Date(observedAt).getTime();
  if (!Number.isFinite(observed)) return 1;
  const ageDays = (Date.now() - observed) / (1000 * 60 * 60 * 24);
  return ageDays > 90 ? 0.6 : 1;
}

function parentVerticalMatch(actual: string, target: string): boolean {
  const a = normalized(actual);
  const t = normalized(target);
  if (!a || !t) return false;
  if (a === t) return false;
  return a.includes(t) || t.includes(a);
}

function resolveFundingStage(results: CollectorResult[]): {
  stage: FundingStage;
  conflicts: string[];
} {
  const signals = results.flatMap((result) => result.fundingSignals);
  if (!signals.length) {
    return { stage: 'Unknown', conflicts: [] };
  }

  const ranked = [...signals].sort((a, b) => {
    const aDate = new Date(a.observedAt).getTime();
    const bDate = new Date(b.observedAt).getTime();
    if (Number.isFinite(aDate) && Number.isFinite(bDate) && aDate !== bDate) {
      return bDate - aDate;
    }
    return b.confidence - a.confidence;
  });

  const winning = ranked[0].stage;
  const alternatives = new Set(
    ranked.map((signal) => signal.stage).filter((stage) => stage !== winning),
  );

  const conflicts = alternatives.size
    ? [
        `Funding stage conflict detected. Selected ${winning}; alternates: ${[...alternatives].join(', ')}`,
      ]
    : [];

  return { stage: winning, conflicts };
}

function sizeSignal(
  results: CollectorResult[],
  icp: ScoringContext['icp'],
): {
  score: number;
  headcountBand: CompanyFitComputation['headcount_band'];
  estimate: number | null;
  sources: Set<string>;
  conflicts: string[];
} {
  const headcountSignals = results.flatMap((result) => result.headcountSignals);
  const weighted = headcountSignals.map((signal) => ({
    value: signal.estimate,
    weight: signal.confidence * staleWeight(signal.observedAt),
    source: signal.source,
  }));

  const avg = weightedAverage(
    weighted.map((v) => ({ value: v.value, weight: v.weight })),
  );
  const estimate = avg == null ? null : Math.max(1, Math.round(avg));
  const sources = new Set(weighted.map((v) => v.source));

  let base = 0;
  if (estimate != null) {
    if (
      estimate >= icp.headcount_ideal_min &&
      estimate <= icp.headcount_ideal_max
    ) {
      base = 1;
    } else if (estimate >= icp.headcount_min && estimate <= icp.headcount_max) {
      base = 0.5;
    }
  }

  const maxEstimate = headcountSignals.reduce(
    (max, signal) => Math.max(max, signal.estimate),
    0,
  );
  const minEstimate = headcountSignals.reduce(
    (min, signal) => Math.min(min, signal.estimate),
    headcountSignals[0]?.estimate ?? 0,
  );
  const conflicts: string[] = [];
  if (
    headcountSignals.length >= 2 &&
    minEstimate > 0 &&
    maxEstimate / minEstimate >= 2.5
  ) {
    conflicts.push(
      `Headcount conflict detected from providers: range ${minEstimate}-${maxEstimate}.`,
    );
  }

  const score = adjustForDataQuality(base, sources);
  return {
    score,
    headcountBand: normalizeHeadcountBand(estimate),
    estimate,
    sources,
    conflicts,
  };
}

function productAlignmentSignal(results: CollectorResult[]): {
  score: number;
  evidence: string[];
  sources: Set<string>;
  confidence: number;
  detractors: string[];
} {
  const categories = results.flatMap((result) => result.categories);
  const useCases = results.flatMap((result) => result.useCases);

  const matchedCategories = distinctBy(categories, (item) =>
    normalized(item.term),
  ).map((item) => item.term);
  const matchedUseCases = distinctBy(useCases, (item) =>
    normalized(item.term),
  ).map((item) => item.term);

  const categoryMatch = matchedCategories.length > 0;
  const useCaseMatch = matchedUseCases.length > 0;

  let base = 0;
  if (categoryMatch && useCaseMatch) base = 1;
  else if (categoryMatch || useCaseMatch) base = 0.5;

  const sources = new Set([
    ...categories.map((item) => item.source),
    ...useCases.map((item) => item.source),
  ]);
  const score = adjustForDataQuality(base, sources);

  const evidence = [
    ...matchedCategories.map((value) => `category_match:${value}`),
    ...matchedUseCases.map((value) => `use_case:${value}`),
  ];

  const confidence = confidenceRound(
    Math.min(1, (sources.size / 2) * (categoryMatch || useCaseMatch ? 1 : 0.4)),
  );

  const detractors: string[] = [];
  if (!categoryMatch) detractors.push('No target category match detected.');
  if (!useCaseMatch) detractors.push('No use-case relevance detected.');

  return {
    score,
    evidence,
    sources,
    confidence,
    detractors,
  };
}

function verticalSignal(
  results: CollectorResult[],
  icp: ScoringContext['icp'],
): {
  score: number;
  matched: string[];
  sources: Set<string>;
} {
  const verticalSignals = results.flatMap((result) => result.verticals);
  const normalizedTargets = icp.target_verticals.map((target) => ({
    raw: target,
    normalized: normalized(target),
  }));

  const exact = new Set<string>();
  const parent = new Set<string>();
  const sources = sourceSet(verticalSignals);

  for (const signal of verticalSignals) {
    const observed = normalized(signal.value);
    for (const target of normalizedTargets) {
      if (!observed || !target.normalized) continue;
      if (observed === target.normalized) {
        exact.add(target.raw);
      } else if (parentVerticalMatch(observed, target.normalized)) {
        parent.add(target.raw);
      }
    }
  }

  let base = 0;
  if (exact.size > 0) base = 1;
  else if (parent.size > 0) base = 0.5;

  return {
    score: adjustForDataQuality(base, sources),
    matched: [...exact, ...parent],
    sources,
  };
}

function wholesaleSignal(results: CollectorResult[]): {
  score: number;
  flattened: Array<{
    signal: WholesaleSignal['signal'];
    confidence: number;
    source: string;
  }>;
  sources: Set<string>;
} {
  const allSignals = results.flatMap((result) => result.wholesaleSignals);
  if (!allSignals.length) {
    return { score: 0, flattened: [], sources: new Set<string>() };
  }

  const grouped = new Map<
    WholesaleSignal['signal'],
    Array<{ confidence: number; source: string }>
  >();
  for (const signal of allSignals) {
    const bucket = grouped.get(signal.signal) ?? [];
    bucket.push({ confidence: signal.confidence, source: signal.source });
    grouped.set(signal.signal, bucket);
  }

  const flattened = [...grouped.entries()].map(([signal, values]) => {
    const strongest = values.reduce(
      (max, value) => Math.max(max, value.confidence),
      0,
    );
    const source = values[0]?.source ?? 'unknown';
    return {
      signal,
      confidence: confidenceRound(strongest),
      source,
    };
  });

  const detectedCount = flattened.filter(
    (signal) => signal.confidence >= 0.55,
  ).length;
  let base = 0;
  if (detectedCount >= 3) base = 1;
  else if (detectedCount >= 1) base = 0.5;

  const sources = new Set(flattened.map((signal) => signal.source));
  return {
    score: adjustForDataQuality(base, sources),
    flattened: flattened.map((signal) => ({
      signal: signal.signal,
      confidence: signal.confidence,
      source: signal.source,
    })),
    sources,
  };
}

function mergeTechStack(
  results: CollectorResult[],
  context: ScoringContext,
): CompanyFitComputation['tech_stack'] {
  const competitor = new Set(
    context.icp.competitor_tools.map((item) => normalized(item)),
  );
  const compatible = new Set(
    context.icp.compatible_tools.map((item) => normalized(item)),
  );

  const merged = new Map<string, { name: string; category: string }>();
  for (const tech of results.flatMap((result) => result.techStack)) {
    const key = normalized(tech.name);
    if (!key) continue;
    if (!merged.has(key)) {
      merged.set(key, { name: tech.name, category: tech.category });
    }
  }

  return [...merged.values()].map((entry) => ({
    name: entry.name,
    category: entry.category,
    is_competitor: competitor.has(normalized(entry.name)),
    is_compatible: compatible.has(normalized(entry.name)),
  }));
}

function aggregateContacts(results: CollectorResult[]): {
  contacts: CompanyFitComputation['contacts_from_company'];
  contactCount: number;
  seniorityMix: CompanyFitComputation['seniority_mix'];
  intentSignals: string[];
} {
  const byCanonical = new Map<
    string,
    CompanyFitComputation['contacts_from_company'][number]
  >();
  for (const contact of results.flatMap((result) => result.contacts)) {
    const key = contact.canonicalId || contact.address;
    if (!key) continue;
    const existing = byCanonical.get(key);
    const intents = Array.from(
      new Set([...(existing?.intent_signals ?? []), ...contact.intentSignals]),
    );
    byCanonical.set(key, {
      address: contact.address,
      canonical_id: contact.canonicalId,
      display_name: contact.displayName,
      seniority: contact.seniority,
      timestamp_received: contact.timestampReceived,
      intent_signals: intents,
    });
  }

  const contacts = [...byCanonical.values()];
  const seniorityMix: CompanyFitComputation['seniority_mix'] = {
    executive: contacts.filter((contact) => contact.seniority === 'executive')
      .length,
    director: contacts.filter((contact) => contact.seniority === 'director')
      .length,
    manager: contacts.filter((contact) => contact.seniority === 'manager')
      .length,
    IC: contacts.filter((contact) => contact.seniority === 'IC').length,
  };

  const intentSignals = Array.from(
    new Set([
      ...results.flatMap((result) => result.intentSignals),
      ...contacts.flatMap((contact) => contact.intent_signals),
    ]),
  );

  return {
    contacts,
    contactCount: contacts.length,
    seniorityMix,
    intentSignals,
  };
}

function compileReasoning(
  entries: EvidenceWithSource[],
  labels: string[],
): string[] {
  const sorted = [...entries].sort((a, b) => b.score - a.score);
  const out: string[] = [];
  for (const [index, entry] of sorted.entries()) {
    const label = labels[index] ?? `factor_${index + 1}`;
    out.push(
      `${label}: contribution=${entry.score.toFixed(3)} (source=${entry.source})`,
    );
  }
  return out;
}

function productRubricSignal(
  rubric: ScoringContext['productRubric'],
  collectors: ScoringContext['collectors'],
): { score: number; reasoning: string[]; detractors: string[] } | null {
  if (!rubric?.length) return null;
  const evidenceText = collectors
    .flatMap((collector) => [
      ...collector.categories.map((item) => item.matched),
      ...collector.useCases.map((item) => item.matched),
      ...collector.verticals.map((item) => item.value),
      ...collector.wholesaleSignals.map((item) => item.snippet ?? item.signal),
      ...collector.intentSignals,
      ...collector.evidenceSnippets.map((item) => item.snippet),
    ])
    .join(' ')
    .toLowerCase();
  const totalWeight = rubric.reduce((sum, row) => sum + row.weight, 0) || 1;
  let matchedWeight = 0;
  const reasoning: string[] = [];
  const detractors: string[] = [];

  for (const row of rubric) {
    const words = normalized(row.criterion)
      .split(/\s+/)
      .filter((word) => word.length >= 4);
    const matched = words.some((word) => evidenceText.includes(word));
    if (matched) {
      matchedWeight += row.weight;
      reasoning.push(`product_rubric: yes (${row.weight}) ${row.criterion}`);
    } else {
      detractors.push(`product_rubric: no (${row.weight}) ${row.criterion}`);
    }
  }

  return {
    score: scoreRound(matchedWeight / totalWeight),
    reasoning,
    detractors,
  };
}

export function computeCompanyFit(
  context: ScoringContext,
): CompanyFitComputation {
  const { collectors, icp } = context;

  const product = productAlignmentSignal(collectors);
  const size = sizeSignal(collectors, icp);
  const vertical = verticalSignal(collectors, icp);
  const wholesale = wholesaleSignal(collectors);
  const funding = resolveFundingStage(collectors);
  const tech = mergeTechStack(collectors, context);
  const contactAggregate = aggregateContacts(collectors);

  const globalFitScore = scoreRound(
    product.score * icp.weights.product_alignment +
      size.score * icp.weights.size +
      vertical.score * icp.weights.vertical +
      wholesale.score * icp.weights.wholesale_posture,
  );
  const rubric = productRubricSignal(context.productRubric, collectors);
  const fitScore = rubric
    ? scoreRound(rubric.score * 0.7 + globalFitScore * 0.3)
    : globalFitScore;

  const evidenceSnippets = distinctBy(
    collectors.flatMap((result) => result.evidenceSnippets),
    (snippet) => `${snippet.source}:${snippet.snippet}`,
  ).slice(0, 40) as EvidenceSnippet[];

  const scoreReasoning = compileReasoning(
    [
      {
        source: [...product.sources][0] ?? 'n/a',
        score: product.score * icp.weights.product_alignment,
      },
      {
        source: [...size.sources][0] ?? 'n/a',
        score: size.score * icp.weights.size,
      },
      {
        source: [...vertical.sources][0] ?? 'n/a',
        score: vertical.score * icp.weights.vertical,
      },
      {
        source: [...wholesale.sources][0] ?? 'n/a',
        score: wholesale.score * icp.weights.wholesale_posture,
      },
    ],
    ['product_alignment', 'size', 'vertical', 'wholesale_posture'],
  );
  if (rubric) {
    scoreReasoning.unshift(...rubric.reasoning);
  }

  const scoreDetractors: string[] = [
    ...product.detractors,
    ...(size.score === 0
      ? ['Headcount is outside configured ICP size bands or missing.']
      : []),
    ...(vertical.score === 0 ? ['No overlapping ICP vertical found.'] : []),
    ...(wholesale.score === 0
      ? ['No wholesale buyer posture signals detected.']
      : []),
    ...(rubric?.detractors ?? []),
  ];

  const sufficientDimensions = [
    product.sources.size >= 2,
    size.sources.size >= 2,
    vertical.sources.size >= 2,
    wholesale.sources.size >= 2,
  ].filter(Boolean).length;

  const confidence = confidenceRound(sufficientDimensions / 4);
  const wholesaleSupportCount = wholesale.flattened.filter(
    (entry) => entry.confidence >= 0.55,
  ).length;

  return {
    domain: context.domain,
    company_name: context.companyName,
    fit_score: fitScore,
    fit_band: scoreBand(fitScore),
    product_alignment_score: scoreRound(product.score),
    product_alignment_evidence: product.evidence,
    size_score: scoreRound(size.score),
    headcount_band: size.headcountBand,
    vertical_score: scoreRound(vertical.score),
    vertical_matched: distinctBy(vertical.matched, (value) =>
      normalized(value),
    ),
    wholesale_posture_score: scoreRound(wholesale.score),
    wholesale_signals: wholesale.flattened.map((entry) => ({
      signal: entry.signal,
      confidence: entry.confidence,
    })),
    tech_stack: tech,
    funding_stage: funding.stage,
    contacts_from_company: contactAggregate.contacts,
    contact_count: contactAggregate.contactCount,
    seniority_mix: contactAggregate.seniorityMix,
    intent_signals_aggregate: contactAggregate.intentSignals,
    score_reasoning: scoreReasoning,
    score_detractors: distinctBy(
      [...scoreDetractors, ...context.conflicts, ...funding.conflicts],
      (entry) => entry,
    ),
    evidence_snippets: evidenceSnippets,
    sources_used: distinctBy(
      collectors.map((result) => result.provider),
      (entry) => entry,
    ),
    confidence,
    requires_review:
      confidence < 0.5 || product.confidence < 0.6 || wholesaleSupportCount < 2,
    product_alignment_confidence: product.confidence,
    wholesale_support_count: wholesaleSupportCount,
  };
}
