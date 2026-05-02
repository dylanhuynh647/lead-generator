import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'crypto';
import { AiService } from '../ai/ai.service';
import { ProductProfile } from '../entities/product-profile.entity';
import { TargetCompanySize } from '../entities/enums';
import type { WebsiteLeadPayload } from './website.adapter';
import { SlidingWindowRateLimiter, clampInt } from './rate-limiter.util';

export type ProspectFitVerificationInput = {
  scrapeJobId: string;
  payload: WebsiteLeadPayload;
  profile: ProductProfile | null;
  heuristicAccepted: boolean;
  heuristicReason: string;
};

export type ProspectFitVerificationResult = {
  accepted: boolean;
  score: number;
  summary: string;
  industry?: string;
  poorFitSignals: string[];
  reason: string;
  aiUsed: boolean;
  cacheHit: boolean;
};

@Injectable()
export class ProspectFitVerifierService {
  private readonly logger = new Logger(ProspectFitVerifierService.name);
  private readonly enabled: boolean;
  private readonly scoreThreshold: number;
  private readonly maxChecksPerJob: number;
  private readonly cacheTtlMs: number;
  private readonly limiter: SlidingWindowRateLimiter;

  private readonly cache = new Map<
    string,
    { value: ProspectFitVerificationResult; expiresAt: number }
  >();
  private readonly inFlight = new Map<
    string,
    Promise<ProspectFitVerificationResult>
  >();
  private readonly runUsage = new Map<
    string,
    { used: number; updatedAt: number }
  >();

  constructor(
    private readonly ai: AiService,
    private readonly config: ConfigService,
  ) {
    this.enabled =
      String(this.config.get('SCRAPER_AI_FIT_VERIFY_ENABLED') ?? 'true') !==
      'false';
    this.scoreThreshold = clampInt(
      this.config.get('SCRAPER_AI_FIT_VERIFY_MIN_SCORE'),
      45,
      1,
      100,
    );
    this.maxChecksPerJob = clampInt(
      this.config.get('SCRAPER_AI_FIT_VERIFY_MAX_PER_JOB'),
      20,
      1,
      200,
    );
    this.cacheTtlMs = clampInt(
      this.config.get('SCRAPER_AI_FIT_VERIFY_CACHE_TTL_MS'),
      6 * 60 * 60 * 1000,
      0,
      86_400_000,
    );
    const maxPerMinute = clampInt(
      this.config.get('SCRAPER_AI_FIT_VERIFY_RATE_PER_MIN'),
      15,
      1,
      600,
    );
    const minIntervalMs = clampInt(
      this.config.get('SCRAPER_AI_FIT_VERIFY_MIN_INTERVAL_MS'),
      2_000,
      0,
      60_000,
    );
    this.limiter = new SlidingWindowRateLimiter(
      maxPerMinute,
      60_000,
      minIntervalMs,
    );
  }

  beginRun(scrapeJobId: string): void {
    this.pruneUsage();
    this.runUsage.set(scrapeJobId, { used: 0, updatedAt: Date.now() });
  }

  async verify(
    input: ProspectFitVerificationInput,
  ): Promise<ProspectFitVerificationResult> {
    this.pruneCache();

    const fallback = this.buildHeuristicResult(
      input,
      this.enabled ? 'heuristic_only' : 'ai_verification_disabled',
    );
    if (!this.enabled) {
      return fallback;
    }
    if (!input.profile) {
      return this.withReason(fallback, 'profile_missing');
    }

    const context = this.buildContextSnippet(input.payload);
    if (!context) {
      return this.withReason(fallback, 'insufficient_context');
    }

    const key = this.cacheKey(input.profile, input.payload, context);
    const cached = this.cache.get(key);
    if (cached && cached.expiresAt > Date.now()) {
      return {
        ...cached.value,
        cacheHit: true,
      };
    }

    const active = this.inFlight.get(key);
    if (active) {
      return active;
    }

    const shouldUseAi = this.consumeBudget(input.scrapeJobId);
    if (!shouldUseAi) {
      return this.withReason(fallback, 'ai_budget_exhausted');
    }

    const work = this.runAiVerification(input, context, key, fallback)
      .catch((err) => {
        const message = err instanceof Error ? err.message : String(err);
        this.logger.warn(
          `AI fit verification failed for ${input.payload.companyName}: ${message}`,
        );
        return this.withReason(fallback, 'ai_verification_error');
      })
      .finally(() => {
        this.inFlight.delete(key);
      });

    this.inFlight.set(key, work);
    return work;
  }

  private async runAiVerification(
    input: ProspectFitVerificationInput,
    context: string,
    cacheKey: string,
    fallback: ProspectFitVerificationResult,
  ): Promise<ProspectFitVerificationResult> {
    const result = await this.limiter.run(() =>
      this.ai.enrichLead(
        {
          companyName: input.payload.companyName,
          descriptionSnippet: context,
          location: input.payload.location,
          industry: input.payload.industry,
          contactUrl: input.payload.contactUrl,
          emails: input.payload.emails,
          employeeCount: input.payload.employeeCount,
        },
        input.profile,
      ),
    );

    const score = clampInt(result.score, fallback.score, 1, 100);
    const poorFitSignals = Array.from(
      new Set(
        (Array.isArray(result.poorFitSignals) ? result.poorFitSignals : [])
          .map((signal) => String(signal).trim().toLowerCase())
          .filter(Boolean),
      ),
    );
    const enrichmentUnavailableSignals = [
      'enrichment_error',
      'ai_not_configured',
      'enrichment_row_missing',
    ];
    const enrichmentUnavailable = poorFitSignals.some((signal) =>
      enrichmentUnavailableSignals.includes(signal),
    );
    if (enrichmentUnavailable) {
      const degraded = this.withReason(fallback, 'ai_enrichment_unavailable');
      if (this.cacheTtlMs > 0) {
        this.cache.set(cacheKey, {
          value: degraded,
          expiresAt: Date.now() + this.cacheTtlMs,
        });
      }
      return degraded;
    }
    const hardSignal = poorFitSignals.some((signal) =>
      [
        'channel_mismatch',
        'category_unknown',
        'operational_gap',
        'strategic_limited',
      ].includes(signal),
    );
    const accepted = score >= this.scoreThreshold && !hardSignal;

    const normalized: ProspectFitVerificationResult = {
      accepted,
      score,
      summary: (result.summary ?? '').trim() || fallback.summary,
      industry: (result.industry ?? '').trim() || input.payload.industry,
      poorFitSignals,
      reason: accepted ? 'ai_fit_verified' : 'ai_fit_rejected',
      aiUsed: true,
      cacheHit: false,
    };

    if (this.cacheTtlMs > 0) {
      this.cache.set(cacheKey, {
        value: normalized,
        expiresAt: Date.now() + this.cacheTtlMs,
      });
    }

    return normalized;
  }

  private buildHeuristicResult(
    input: ProspectFitVerificationInput,
    reason: string,
  ): ProspectFitVerificationResult {
    const score = this.heuristicScore(
      input.payload,
      input.profile,
      input.heuristicAccepted,
    );
    const summaryPrefix = input.heuristicAccepted
      ? 'Heuristic fit gate passed.'
      : 'Heuristic fit gate flagged weak alignment.';

    return {
      accepted: true,
      score,
      summary: `${summaryPrefix} Reason: ${input.heuristicReason}.`,
      industry: input.payload.industry,
      poorFitSignals: input.heuristicAccepted ? [] : [input.heuristicReason],
      reason,
      aiUsed: false,
      cacheHit: false,
    };
  }

  private heuristicScore(
    payload: WebsiteLeadPayload,
    profile: ProductProfile | null,
    heuristicAccepted: boolean,
  ): number {
    const text = [
      payload.companyName,
      payload.industry ?? '',
      payload.initialSummary ?? '',
      payload.searchQuery ?? '',
      payload.location ?? '',
      payload.sourceUrl,
      payload.contactUrl ?? '',
      ...(payload.emails ?? []),
      profile?.productName ?? '',
      profile?.productCategory ?? '',
      profile?.description ?? '',
    ]
      .join(' ')
      .toLowerCase();

    const keywords = (profile?.fitKeywords ?? [])
      .map((entry) => entry.trim().toLowerCase())
      .filter((entry) => entry.length >= 3);
    const industries = (profile?.targetIndustries ?? [])
      .map((entry) => entry.trim().toLowerCase())
      .filter((entry) => entry.length >= 3);

    const keywordHits = keywords.filter((entry) => text.includes(entry)).length;
    const industryHits = industries.filter((entry) =>
      text.includes(entry),
    ).length;

    const productTerms = this.extractProductTerms(profile);
    const offeringHits = productTerms.filter((entry) =>
      text.includes(entry),
    ).length;

    const hasKnownForOrSellSignal =
      /(known for|speciali[sz]es in|we sell|our products|catalog|collections?|products?|services?)/i.test(
        text,
      );
    const hasBuyerChannelSignal =
      /(distributor|reseller|dealer|stockist|wholesale account|private\s*label|procurement|purchasing|retail partners?|vendor application|channel partners?)/i.test(
        text,
      );
    const sellerOnlyStorefrontSignal =
      /(add\s+to\s+cart|checkout|shop now|new arrivals|lookbook|size chart|wishlist|free shipping|returns? policy)/i.test(
        text,
      );
    const hasContactPage =
      !!payload.contactUrl ||
      /(contact|about|team|reach us|get in touch)/i.test(text);
    const salesEmailCount = (payload.emails ?? []).filter((email) =>
      /^(sales|partnerships?|bizdev|business|bd|wholesale|distribution|procurement|purchasing|orders?|commercial|hello|info)@/i.test(
        email,
      ),
    ).length;
    const contactabilityScore =
      (hasContactPage ? 8 : -4) +
      (salesEmailCount > 0
        ? Math.min(8, salesEmailCount * 3)
        : (payload.emails?.length ?? 0) > 0
          ? 3
          : -6);

    const pricingAlignment = this.pricingAlignmentScore(text, profile);
    const sizeAlignment = this.companySizeAlignmentScore(
      payload,
      text,
      profile,
    );

    let score = 28;
    if (payload.domain) score += 8;
    if (payload.location) score += 4;
    score += Math.min(26, keywordHits * 7);
    score += Math.min(20, industryHits * 10);
    score += Math.min(16, offeringHits * 6);
    if (hasKnownForOrSellSignal && hasBuyerChannelSignal) score += 8;
    else if (hasKnownForOrSellSignal && !hasBuyerChannelSignal) score -= 6;
    if (sellerOnlyStorefrontSignal && !hasBuyerChannelSignal) score -= 10;
    score += pricingAlignment;
    score += sizeAlignment;
    score += contactabilityScore;
    if (!heuristicAccepted) score -= 14;

    return Math.max(1, Math.min(100, Math.round(score)));
  }

  private extractProductTerms(profile: ProductProfile | null): string[] {
    if (!profile) return [];
    const raw = [
      profile.productName,
      profile.productCategory ?? '',
      profile.description ?? '',
    ]
      .join(' ')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((token) => token.length >= 4);

    const stop = new Set([
      'with',
      'from',
      'that',
      'this',
      'your',
      'their',
      'have',
      'will',
      'into',
      'about',
      'across',
      'solutions',
      'product',
      'products',
      'service',
      'services',
      'business',
      'company',
    ]);

    const out: string[] = [];
    for (const token of raw) {
      if (stop.has(token)) continue;
      if (out.includes(token)) continue;
      out.push(token);
      if (out.length >= 16) break;
    }
    return out;
  }

  private pricingAlignmentScore(
    text: string,
    profile: ProductProfile | null,
  ): number {
    const premiumSignals =
      /(premium|luxury|high[-\s]?end|designer|exclusive|top[-\s]?tier|enterprise)/i.test(
        text,
      );
    const valueSignals =
      /(budget|value|discount|affordable|low[-\s]?cost|wholesale|mass[-\s]?market)/i.test(
        text,
      );

    const profileText = [
      profile?.productName ?? '',
      profile?.productCategory ?? '',
      profile?.description ?? '',
    ]
      .join(' ')
      .toLowerCase();
    const profilePremium =
      /(premium|luxury|high[-\s]?end|exclusive|enterprise)/i.test(profileText);
    const profileValue =
      /(value|discount|budget|mass[-\s]?market|affordable)/i.test(profileText);

    if (profilePremium && premiumSignals) return 8;
    if (profilePremium && valueSignals) return -7;
    if (profileValue && valueSignals) return 8;
    if (profileValue && premiumSignals) return -6;
    if (premiumSignals || valueSignals) return 2;
    return 0;
  }

  private companySizeAlignmentScore(
    payload: WebsiteLeadPayload,
    text: string,
    profile: ProductProfile | null,
  ): number {
    if (!profile?.targetCompanySize) return 0;

    const employeeCount = Number.isFinite(payload.employeeCount)
      ? Number(payload.employeeCount)
      : null;
    let inferredSize: TargetCompanySize | null = null;

    if (employeeCount != null) {
      if (employeeCount <= 200) inferredSize = TargetCompanySize.SMB;
      else if (employeeCount <= 2000)
        inferredSize = TargetCompanySize.MID_MARKET;
      else inferredSize = TargetCompanySize.ENTERPRISE;
    } else {
      if (
        /(small business|local business|boutique|owner[-\s]?operated|family[-\s]?owned|startup)/i.test(
          text,
        )
      ) {
        inferredSize = TargetCompanySize.SMB;
      } else if (
        /(mid[-\s]?market|regional chain|multi[-\s]?location|growth stage)/i.test(
          text,
        )
      ) {
        inferredSize = TargetCompanySize.MID_MARKET;
      } else if (
        /(enterprise|fortune\s*500|global|multinational|public company|conglomerate)/i.test(
          text,
        )
      ) {
        inferredSize = TargetCompanySize.ENTERPRISE;
      }
    }

    if (!inferredSize) return -2;
    if (inferredSize === profile.targetCompanySize) return 12;

    const isNearMatch =
      (profile.targetCompanySize === TargetCompanySize.MID_MARKET &&
        (inferredSize === TargetCompanySize.SMB ||
          inferredSize === TargetCompanySize.ENTERPRISE)) ||
      (profile.targetCompanySize === TargetCompanySize.SMB &&
        inferredSize === TargetCompanySize.MID_MARKET) ||
      (profile.targetCompanySize === TargetCompanySize.ENTERPRISE &&
        inferredSize === TargetCompanySize.MID_MARKET);

    return isNearMatch ? -4 : -10;
  }

  private buildContextSnippet(payload: WebsiteLeadPayload): string {
    const parts = [
      payload.initialSummary ?? '',
      payload.industry ?? '',
      payload.searchQuery ?? '',
      payload.employeeCount ? `employees:${payload.employeeCount}` : '',
      payload.contactUrl ? `contact:${payload.contactUrl}` : '',
      (payload.emails ?? []).length
        ? `emails:${(payload.emails ?? []).slice(0, 6).join(',')}`
        : '',
      payload.sourceUrl,
    ]
      .map((part) => part.trim())
      .filter((part) => part.length > 0);
    return parts.join(' | ').slice(0, 900);
  }

  private cacheKey(
    profile: ProductProfile,
    payload: WebsiteLeadPayload,
    context: string,
  ): string {
    return createHash('sha1')
      .update(
        [
          profile.id,
          profile.updatedAt.toISOString(),
          payload.domain ?? '',
          payload.companyName.toLowerCase(),
          payload.location ?? '',
          context,
        ].join('||'),
      )
      .digest('hex');
  }

  private consumeBudget(scrapeJobId: string): boolean {
    const current = this.runUsage.get(scrapeJobId) ?? {
      used: 0,
      updatedAt: Date.now(),
    };
    if (current.used >= this.maxChecksPerJob) {
      return false;
    }
    current.used += 1;
    current.updatedAt = Date.now();
    this.runUsage.set(scrapeJobId, current);
    return true;
  }

  private pruneCache(): void {
    if (this.cache.size === 0) return;
    const now = Date.now();
    for (const [key, row] of this.cache.entries()) {
      if (row.expiresAt <= now) {
        this.cache.delete(key);
      }
    }
  }

  private pruneUsage(): void {
    if (this.runUsage.size < 1_000) return;
    const cutoff = Date.now() - 6 * 60 * 60 * 1000;
    for (const [key, value] of this.runUsage.entries()) {
      if (value.updatedAt < cutoff) {
        this.runUsage.delete(key);
      }
    }
  }

  private withReason(
    row: ProspectFitVerificationResult,
    reason: string,
  ): ProspectFitVerificationResult {
    return {
      ...row,
      reason,
    };
  }
}
