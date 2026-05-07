import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { load } from 'cheerio';
import { chromium, type Browser } from 'playwright';
import { isBlockedContentDomain } from '../common/content-domain-blocklist';
import { filterBusinessEmails } from '../common/email-blocklist';
import { LeadSourceType } from '../entities/enums';
import { AiService } from '../ai/ai.service';
import { ScraperService } from './scraper.service';
import { parseHtmlPage, sortUrlsByCrawlPriority } from './html.util';
import { registrableHost, sameRegistrableDomain } from './url.util';
import { clampInt, mapConcurrent } from './rate-limiter.util';

export type WebsiteLeadPayload = {
  companyName: string;
  domain: string | null;
  emails: string[];
  employeeCount?: number;
  consentBasisUrl: string;
  contactUrl?: string;
  sourceUrl: string;
  searchQuery?: string;
  initialSummary: string;
  location?: string;
  industry?: string;
  sourceType: LeadSourceType;
};

@Injectable()
export class WebsiteAdapter {
  private readonly logger = new Logger(WebsiteAdapter.name);
  private readonly suggestedDomainCache = new Map<
    string,
    { domains: string[]; expiresAt: number }
  >();

  constructor(
    private readonly scraper: ScraperService,
    private readonly config: ConfigService,
    private readonly ai: AiService,
  ) {}

  private maxDepth(): number {
    return Math.max(
      0,
      Math.min(6, Number(this.config.get('SCRAPER_CRAWL_DEPTH') ?? 2)),
    );
  }

  private normalizeCompanyName(value: string): string {
    const trimmed = value.trim().replace(/\s+/g, ' ');
    if (!trimmed) return trimmed;

    const domainLike = trimmed.replace(/^www\./i, '').toLowerCase();
    if (/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/i.test(domainLike)) {
      const noTld = domainLike.replace(/\.[a-z]{2,}$/i, '');
      const label = noTld.split('.').pop() ?? noTld;
      return this.toDisplayCompanyName(label)
        .replace(/[-_]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    }

    const titleParts = trimmed
      .split(/\s+(?:\||-|–|—|:)\s+|\s*(?:\||–|—)\s*/g)
      .map((part) => part.trim())
      .filter(Boolean);
    const titlePart =
      titleParts.length > 1
        ? (titleParts.find(
            (part) =>
              !/^(home|welcome|contact|about|products|services|shop|store|blog|news)$/i.test(
                part,
              ),
          ) ?? titleParts[0])
        : trimmed;

    const cleaned = titlePart
      .replace(
        /\s*[\-|–—|:]\s*(Home|Official Site|Homepage|Contact Us|About Us|Welcome)\s*$/i,
        '',
      )
      .replace(
        /^(Home|Official Site|Homepage|Contact Us|About Us|Welcome)\s*[\-|–—|:]\s*/i,
        '',
      )
      .replace(/\.(?:com|ca|net|org|io|co|biz|info)\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim();

    return this.toDisplayCompanyName(cleaned);
  }

  private toDisplayCompanyName(value: string): string {
    const cleaned = value.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!cleaned) return cleaned;
    if (/[A-Z]/.test(cleaned.slice(1))) return cleaned;

    const minorWords = new Set(['and', 'or', 'of', 'the', 'for', 'to', 'in']);
    return cleaned
      .split(' ')
      .map((part, index) => {
        const normalized = part.toLowerCase();
        if (index > 0 && minorWords.has(normalized)) return normalized;
        return `${normalized.charAt(0).toUpperCase()}${normalized.slice(1)}`;
      })
      .join(' ');
  }

  private companyNameScore(candidate: string, siteRoot: string): number {
    const normalized = this.normalizeCompanyName(candidate);
    const lower = normalized.toLowerCase();
    if (!lower || lower.length < 2) return -100;
    if (
      /^(home|welcome|contact|about|products|services|shop|store|blog|news)$/i.test(
        lower,
      )
    )
      return -50;
    if (/(near me|search result|directory|best .* in|top .* in)/i.test(lower))
      return -40;

    let score = 0;
    if (
      /\b(inc|llc|ltd|limited|corp|corporation|company|co\.|group|solutions|systems|services)\b/i.test(
        normalized,
      )
    ) {
      score += 8;
    }
    if (
      candidate.includes('|') ||
      candidate.includes(' - ') ||
      candidate.includes(' – ') ||
      candidate.includes(' — ')
    ) {
      score -= 4;
    }
    if (normalized.split(/\s+/).length > 7) score -= 8;

    try {
      const hostLabel = new URL(siteRoot).hostname
        .replace(/^www\./i, '')
        .split('.')[0]
        .toLowerCase();
      if (hostLabel && lower.includes(hostLabel.replace(/[-_]+/g, ' ')))
        score += 6;
    } catch {
      // Keep metadata-only score when URL parsing fails.
    }

    return score;
  }

  private resolveCompanyName(
    candidates: string[],
    siteRoot: string,
    fallback: string,
  ): string {
    const ranked = candidates
      .map((candidate) => ({
        value: this.normalizeCompanyName(candidate),
        score: this.companyNameScore(candidate, siteRoot),
      }))
      .filter((row) => row.value && row.score > -20)
      .sort((a, b) => b.score - a.score || a.value.length - b.value.length);

    return ranked[0]?.value || this.normalizeCompanyName(fallback);
  }

  private maxPages(): number {
    return Math.max(
      1,
      Math.min(80, Number(this.config.get('SCRAPER_WEBSITE_MAX_PAGES') ?? 2)),
    );
  }

  private navTimeout(): number {
    return Number(this.config.get('SCRAPER_PLAYWRIGHT_TIMEOUT_MS') ?? 8_000);
  }

  private perSeedTimeoutMs(): number {
    return Number(this.config.get('SCRAPER_PER_SEED_TIMEOUT_MS') ?? 6_000);
  }

  private seedCrawlConcurrency(): number {
    return clampInt(
      this.config.get('SCRAPER_SEED_CRAWL_CONCURRENCY'),
      8,
      1,
      12,
    );
  }

  private maxDiscoveredDomains(): number {
    return Math.max(
      1,
      Math.min(20, Number(this.config.get('SCRAPER_QUERY_MAX_DOMAINS') ?? 4)),
    );
  }

  private searchEngineProvider(): 'duckduckgo' | 'google' {
    const raw = (
      this.config.get<string>('SCRAPER_SEARCH_ENGINE_PROVIDER') ?? 'duckduckgo'
    )
      .trim()
      .toLowerCase();
    return raw === 'google' ? 'google' : 'duckduckgo';
  }

  private apifyToken(): string {
    return (this.config.get<string>('APIFY_TOKEN') ?? '').trim();
  }

  private apifyGoogleSearchActorId(): string {
    return (
      this.config.get<string>('SCRAPER_APIFY_GOOGLE_SEARCH_ACTOR_ID') ??
      'apify/google-search-scraper'
    ).trim();
  }

  private domainAiTopUpThreshold(): number {
    return Math.max(
      0,
      Math.min(
        this.maxDiscoveredDomains(),
        Number(this.config.get('SCRAPER_AI_DOMAIN_TOPUP_THRESHOLD') ?? 0),
      ),
    );
  }

  private aiDomainSuggestionCacheTtlMs(): number {
    return Math.max(
      0,
      Number(this.config.get('SCRAPER_AI_DOMAIN_CACHE_TTL_MS') ?? 300_000),
    );
  }

  private normalizeDomainSuggestionKey(query: string): string {
    return query.trim().toLowerCase().replace(/\s+/g, ' ');
  }

  private getCachedDomainSuggestions(query: string): string[] | null {
    const key = this.normalizeDomainSuggestionKey(query);
    const cached = this.suggestedDomainCache.get(key);
    if (!cached) return null;
    if (cached.expiresAt <= Date.now()) {
      this.suggestedDomainCache.delete(key);
      return null;
    }
    return [...cached.domains];
  }

  private setCachedDomainSuggestions(query: string, domains: string[]): void {
    const ttl = this.aiDomainSuggestionCacheTtlMs();
    if (ttl <= 0) return;
    const key = this.normalizeDomainSuggestionKey(query);
    this.suggestedDomainCache.set(key, {
      domains: [...domains],
      expiresAt: Date.now() + ttl,
    });
  }

  private async fetchWithRetry(
    url: string,
    init: RequestInit,
    attempts = 2,
  ): Promise<Response> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        return await fetch(url, init);
      } catch (err) {
        lastError = err;
        if (attempt < attempts) {
          const backoffMs = 250 * attempt;
          await new Promise((resolve) => setTimeout(resolve, backoffMs));
        }
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  async searchAndCrawl(queryOrSeed: string): Promise<WebsiteLeadPayload[]> {
    const raw = queryOrSeed.trim();
    if (!raw) return [];

    if (this.tryParseUrl(raw)) {
      const payload = await this.crawlFromSeed(raw, {
        sourceType: LeadSourceType.WEBSITE,
        searchQuery: raw,
      });
      return payload ? [payload] : [];
    }

    const seeds = await this.discoverDomainSeeds(raw);
    if (seeds.length === 0) {
      await this.scraper.addComplianceDecision(
        `search:${raw}`,
        false,
        'domain_discovery_no_candidates',
      );
      return [];
    }
    const rows = await mapConcurrent(
      seeds,
      this.seedCrawlConcurrency(),
      async (seed): Promise<WebsiteLeadPayload | null> => {
      const compliance = await this.scraper.isWebsiteCrawlAllowed(seed);
      if (!compliance.allowed) {
        this.logger.debug(
          `Skipping discovered domain (${compliance.reason}): ${seed}`,
        );
        return null;
      }

      let payload: WebsiteLeadPayload | null = null;
      try {
        payload = await withTimeout(
          this.crawlFromSeed(seed, {
            sourceType: LeadSourceType.WEBSITE,
            sourceUrl: seed,
            searchQuery: raw,
          }),
          this.perSeedTimeoutMs(),
        );
      } catch {
        this.logger.warn(`Seed crawl timed out: ${seed}`);
        payload = this.buildFallbackSeedPayload(seed, raw);
      }
      if (!payload) {
        payload = this.buildFallbackSeedPayload(seed, raw);
      }
      return payload;
      },
    );
    return rows.filter((payload): payload is WebsiteLeadPayload => !!payload);
  }

  private discoveryTimeoutMs(): number {
    return Math.max(
      2_000,
      Math.min(
        20_000,
        Number(this.config.get('SCRAPER_DISCOVERY_TIMEOUT_MS') ?? 6_000),
      ),
    );
  }

  private buildFallbackSeedPayload(
    seed: string,
    searchQuery: string,
  ): WebsiteLeadPayload | null {
    try {
      const u = new URL(seed);
      const host = u.hostname.replace(/^www\./i, '');
      const domain = registrableHost(seed) || host || null;
      const companyName =
        (domain ?? host)
          .replace(/\.[a-z]{2,}$/i, '')
          .replace(/[.-]+/g, ' ')
          .trim() || host;

      return {
        companyName: this.normalizeCompanyName(companyName),
        domain,
        emails: [],
        consentBasisUrl: seed,
        sourceUrl: seed,
        searchQuery,
        initialSummary: `Seed discovered for query: ${searchQuery}`,
        sourceType: LeadSourceType.WEBSITE,
      };
    } catch {
      return null;
    }
  }

  private tryParseUrl(value: string): URL | null {
    try {
      return new URL(value.includes('://') ? value : `https://${value}`);
    } catch {
      return null;
    }
  }

  private async discoverDomainSeeds(query: string): Promise<string[]> {
    const normalizedQuery = query.toLowerCase();
    const isMassMarketApparel =
      /(shirt|t-?shirt|apparel|clothing|garment|uniform|dress shirt|button\s*down)/i.test(
        normalizedQuery,
      );

    const prependHints = (q: string): string => {
      if (!isMassMarketApparel) return q;
      const hasChannelHint =
        /(wholesale|distributor|supplier|private label|value apparel|discount)/i.test(
          q,
        );
      if (hasChannelHint) return q;
      return `${q} wholesale distributor private label value apparel`;
    };

    const hintedQuery = prependHints(query);
    const primaryProvider = this.searchEngineProvider();
    let seeds =
      primaryProvider === 'google'
        ? await this.discoverFromGoogleSearchApi(hintedQuery)
        : await this.discoverFromDuckDuckGo(hintedQuery);

    if (seeds.length === 0) {
      seeds =
        primaryProvider === 'google'
          ? await this.discoverFromDuckDuckGo(hintedQuery)
          : await this.discoverFromGoogleSearchApi(hintedQuery);
    }
    if (seeds.length === 0) {
      seeds = await this.discoverFromBing(hintedQuery);
    }
    if (seeds.length === 0) {
      seeds = await this.discoverFromJina(hintedQuery);
    }
    if (seeds.length <= this.domainAiTopUpThreshold()) {
      const aiSeedQuery = hintedQuery;
      const cachedDomains = this.getCachedDomainSuggestions(aiSeedQuery);
      const aiDomains =
        cachedDomains ??
        (await this.ai.suggestProspectDomains(
          aiSeedQuery,
          this.maxDiscoveredDomains(),
        ));
      if (!cachedDomains) {
        this.setCachedDomainSuggestions(aiSeedQuery, aiDomains);
      }
      const aiSeeds = aiDomains
        .map((d) => d.trim().toLowerCase())
        .filter((d) => /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(d))
        .filter((d) => !this.isExcludedDiscoveryHost(d))
        .map((d) => `https://${d}/`);

      if (aiSeeds.length > 0) {
        const merged = Array.from(new Set([...aiSeeds, ...seeds])).slice(
          0,
          this.maxDiscoveredDomains(),
        );
        seeds = merged;
        await this.scraper.addComplianceDecision(
          `search:${query}`,
          true,
          `domain_discovery_ai_candidates_${aiSeeds.length}`,
        );
      }
    }

    this.logger.log(
      `Discovered ${seeds.length} candidate domains for query: ${query}`,
    );
    if (seeds.length > 0) {
      await this.scraper.addComplianceDecision(
        `search:${query}`,
        true,
        `domain_discovery_candidates_${seeds.length}`,
      );
    }
    return seeds;
  }

  private async discoverFromDuckDuckGo(query: string): Promise<string[]> {
    const searchUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
    let res: Response;
    try {
      res = await this.fetchWithRetry(
        searchUrl,
        {
          headers: { 'User-Agent': this.scraper.getUserAgent() },
          redirect: 'follow',
          signal: AbortSignal.timeout(this.discoveryTimeoutMs()),
        },
        2,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(
        `DuckDuckGo discovery failed (network) for query "${query}": ${message}`,
      );
      return [];
    }

    if (!res.ok) {
      this.logger.warn(
        `DuckDuckGo discovery failed (${res.status}) for query: ${query}`,
      );
      return [];
    }

    const html = await res.text();
    return this.extractSeedsFromSearchHtml(html, 'https://duckduckgo.com');
  }

  private async discoverFromGoogleSearchApi(query: string): Promise<string[]> {
    const apifyToken = this.apifyToken();
    if (!apifyToken) {
      return [];
    }

    const max = this.maxDiscoveredDomains();
    const hosts = new Set<string>();
    const seeds: string[] = [];
    const actorPath = this.apifyGoogleSearchActorId().replace(/\//g, '~');
    const apiUrl = new URL(
      `https://api.apify.com/v2/acts/${actorPath}/run-sync-get-dataset-items`,
    );
    apiUrl.searchParams.set('token', apifyToken);
    apiUrl.searchParams.set('clean', 'true');
    apiUrl.searchParams.set('format', 'json');

    const input = {
      queries: query,
      maxPagesPerQuery: Math.max(
        1,
        Math.min(
          5,
          Number(this.config.get('SCRAPER_APIFY_GOOGLE_SEARCH_MAX_PAGES') ?? 2),
        ),
      ),
      resultsPerPage: Math.max(1, Math.min(10, max)),
      mobileResults: false,
      includeUnfilteredResults: false,
      saveHtml: false,
    };

    try {
      const res = await this.fetchWithRetry(
        apiUrl.toString(),
        {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'User-Agent': this.scraper.getUserAgent(),
          },
          body: JSON.stringify(input),
          redirect: 'follow',
          signal: AbortSignal.timeout(this.discoveryTimeoutMs()),
        },
        2,
      );
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        this.logger.warn(
          `Apify Google search scraper failed (${res.status}) for query "${query}": ${body.slice(0, 200)}`,
        );
        return [];
      }

      const rows = (await res.json()) as unknown;
      if (!Array.isArray(rows)) return [];

      const candidateUrls: string[] = [];
      for (const row of rows) {
        if (!row || typeof row !== 'object') continue;
        const rec = row as {
          url?: string;
          link?: string;
          organicResults?: Array<{ url?: string; link?: string }>;
        };
        if (Array.isArray(rec.organicResults)) {
          for (const organic of rec.organicResults) {
            const href = (organic?.url ?? organic?.link ?? '').trim();
            if (href) candidateUrls.push(href);
          }
          continue;
        }
        const href = (rec.url ?? rec.link ?? '').trim();
        if (href) candidateUrls.push(href);
      }

      for (const href of candidateUrls) {
        const resolved = this.resolveSearchResultUrl(
          href,
          'https://www.google.com',
        );
        if (!resolved) continue;

        const host = registrableHost(resolved);
        if (
          !host ||
          hosts.has(host) ||
          this.isExcludedDiscoveryHost(host) ||
          !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host)
        ) {
          continue;
        }

        hosts.add(host);
        seeds.push(`https://${host}/`);
        if (seeds.length >= max) break;
      }
    } catch (err) {
      this.logger.warn(
        `Apify Google search scraper request failed for query "${query}": ${String(err)}`,
      );
    }

    return seeds;
  }

  private async discoverFromBing(query: string): Promise<string[]> {
    const searchUrl = `https://www.bing.com/search?q=${encodeURIComponent(query)}`;
    try {
      const res = await this.fetchWithRetry(
        searchUrl,
        {
          headers: { 'User-Agent': this.scraper.getUserAgent() },
          redirect: 'follow',
          signal: AbortSignal.timeout(this.discoveryTimeoutMs()),
        },
        2,
      );
      if (!res.ok) return [];
      const html = await res.text();
      return this.extractSeedsFromSearchHtml(html, 'https://www.bing.com');
    } catch {
      return [];
    }
  }

  private async discoverFromJina(query: string): Promise<string[]> {
    const sourceUrl = `http://www.bing.com/search?q=${encodeURIComponent(query)}`;
    const jinaUrl = `https://r.jina.ai/${sourceUrl}`;
    try {
      const res = await this.fetchWithRetry(
        jinaUrl,
        {
          headers: { 'User-Agent': this.scraper.getUserAgent() },
          redirect: 'follow',
          signal: AbortSignal.timeout(this.discoveryTimeoutMs()),
        },
        2,
      );
      if (!res.ok) return [];
      const text = await res.text();
      const urls = text.match(/https?:\/\/[^\s\])>]+/g) ?? [];
      const hosts = new Set<string>();
      const seeds: string[] = [];
      const max = this.maxDiscoveredDomains();
      for (const raw of urls) {
        const resolved = this.resolveSearchResultUrl(
          raw,
          'https://www.bing.com',
        );
        if (!resolved) continue;
        const host = registrableHost(resolved);
        if (
          !host ||
          hosts.has(host) ||
          this.isExcludedDiscoveryHost(host) ||
          !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host)
        )
          continue;
        hosts.add(host);
        seeds.push(`https://${host}/`);
        if (seeds.length >= max) break;
      }
      return seeds;
    } catch {
      return [];
    }
  }

  private extractSeedsFromSearchHtml(html: string, baseUrl: string): string[] {
    const $ = load(html);
    const hosts = new Set<string>();
    const seeds: string[] = [];
    const max = this.maxDiscoveredDomains();

    const pushResolved = (href: string) => {
      if (seeds.length >= max) return;
      const resolved = this.resolveSearchResultUrl(href, baseUrl);
      if (!resolved) return;
      const host = registrableHost(resolved);
      if (!host || hosts.has(host) || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host))
        return;
      if (this.isExcludedDiscoveryHost(host)) return;
      hosts.add(host);
      seeds.push(`https://${host}/`);
    };

    $('a.result__a, .result-link, li.b_algo h2 a').each((_, el) => {
      const href = $(el).attr('href')?.trim();
      if (!href) return;
      pushResolved(href);
    });

    return seeds;
  }

  private isExcludedDiscoveryHost(host: string): boolean {
    if (isBlockedContentDomain(host)) return true;
    if (/(^|\.)dictionary\./i.test(host)) return true;
    if (/(^|\.)thesaurus\./i.test(host)) return true;
    if (
      /(dictionary|thesaurus|definitions|definition|wordfinder|wordnik|vocabulary)/i.test(
        host,
      )
    )
      return true;
    if (/(clinic|hospital|healthsystem|medical|pharma)/i.test(host))
      return true;
    if (/(zmenu|menuwithprice|allmenus|menuism)/i.test(host)) return true;

    const blocked = [
      'duckduckgo.com',
      'google.',
      'bing.',
      'yahoo.',
      'baidu.',
      'yandex.',
      'ecosia.',
      'startpage.com',
      'wikipedia.org',
      'wikidata.org',
      'w3.org',
      'github.com',
      'gitlab.com',
      'npmjs.com',
      'pypi.org',
      'youtube.com',
      'facebook.com',
      'instagram.com',
      'linkedin.com',
      'x.com',
      'twitter.com',
      'g2.com',
      'capterra.com',
      'softwareadvice.com',
      'gartner.com',
      'trustpilot.com',
      'crunchbase.com',
      'reddit.com',
      'quora.com',
      'medium.com',
      'myinstants.com',
      'gasbuddy.com',
      'pinterest.com',
      'imgur.com',
      'fandom.com',
      'soundcloud.com',
      'spotify.com',
      'tiktok.com',
      'etsy.com',
      'amazon.',
      'walmart.',
      'ebay.',
      'ubereats.com',
      'doordash.com',
      'grubhub.com',
      'opentable.com',
      'tripadvisor.com',
      'yelp.com',
      'zmenu.com',
      'menuwithprice.com',
      'allmenus.com',
      'menuism.com',
      'dictionary.com',
      'merriam-webster.com',
      'cambridge.org',
      'cambridgedictionary.org',
      'collinsdictionary.com',
      'thefreedictionary.com',
      'yourdictionary.com',
      'thesaurus.com',
      'wiktionary.org',
      'wordnik.com',
      'vocabulary.com',
      'macmillandictionary.com',
      'oxfordlearnersdictionaries.com',
      'oxforddictionaries.com',
      'dictionary.cambridge.org',
      'definitions.net',
      'thewordfinder.com',
      'reverse.dictionary',
    ];
    return blocked.some((b) => host.includes(b));
  }

  private resolveSearchResultUrl(
    href: string,
    baseUrl = 'https://duckduckgo.com',
  ): string | null {
    try {
      const direct = new URL(href, baseUrl);
      const uddg = direct.searchParams.get('uddg');
      if (uddg) {
        const decoded = decodeURIComponent(uddg);
        if (/^https?:\/\//i.test(decoded)) return decoded;
      }
      if (/^https?:\/\//i.test(direct.href)) return direct.href;
      return null;
    } catch {
      return null;
    }
  }

  /**
   * Full website crawl from a seed URL (homepage or inner page).
   * Returns null if robots disallow the seed or no business emails found.
   */
  async crawlFromSeed(
    seedInput: string,
    options?: {
      sourceType?: LeadSourceType;
      sourceUrl?: string;
      searchQuery?: string;
      companyNameHint?: string;
      locationHint?: string;
      industryHint?: string;
      employeeCountHint?: number;
    },
  ): Promise<WebsiteLeadPayload | null> {
    const sourceType = options?.sourceType ?? LeadSourceType.WEBSITE;
    let seed: URL;
    try {
      seed = new URL(
        seedInput.trim().includes('://')
          ? seedInput.trim()
          : `https://${seedInput.trim()}`,
      );
    } catch {
      this.logger.warn(`Invalid website seed: ${seedInput}`);
      return null;
    }

    const compliance = await this.scraper.isWebsiteCrawlAllowed(seed.href);
    if (!compliance.allowed) {
      this.logger.warn(
        `Policy check blocked website crawl (${compliance.reason}): ${seed.href}`,
      );
      return null;
    }

    const siteRoot = `${seed.protocol}//${seed.hostname}/`;
    const ua = this.scraper.getUserAgent();

    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({
        headless: true,
        args: ['--disable-dev-shm-usage', '--no-sandbox', '--disable-gpu'],
      });
      const ctx = await browser.newContext({
        userAgent: ua,
        locale: 'en-US',
      });
      const emailFirstSeen = new Map<string, string>();
      const contactCandidates = new Set<string>();
      const companyNameCandidates = new Set<string>();
      const snippets: string[] = [];
      try {
        const page = await ctx.newPage();
        page.setDefaultTimeout(this.navTimeout());

        const visited = new Set<string>();
        const queue: { url: string; depth: number }[] = [
          { url: seed.href, depth: 0 },
        ];
        let pages = 0;
        let consecutiveHttpFailures = 0;
        const maxP = this.maxPages();
        const maxD = this.maxDepth();

        while (queue.length > 0 && pages < maxP) {
          await this.scraper.perDomainDelay();
          const next = queue.shift()!;
          const norm = this.normalizeVisitedKey(next.url);
          if (visited.has(norm)) continue;
          visited.add(norm);

          if (!(await this.scraper.isUrlAllowedByRobots(next.url))) {
            this.logger.debug(`Skip (robots): ${next.url}`);
            continue;
          }

          try {
            const res = await page.goto(next.url, {
              waitUntil: 'domcontentloaded',
              timeout: this.navTimeout(),
            });
            if (!res || !res.ok()) {
              consecutiveHttpFailures += 1;
              this.logger.debug(`HTTP ${res?.status()}: ${next.url}`);
              if (consecutiveHttpFailures >= 3) {
                this.logger.debug(
                  `Stopping crawl for seed after repeated HTTP failures: ${seed.href}`,
                );
                break;
              }
              continue;
            }
            consecutiveHttpFailures = 0;
            const html = await page.content();
            const parsed = parseHtmlPage(html, next.url, siteRoot);
            if (parsed.description) snippets.push(parsed.description);
            for (const candidate of parsed.companyNameCandidates) {
              companyNameCandidates.add(candidate);
            }

            for (const em of parsed.emails) {
              const lower = em.toLowerCase();
              if (!emailFirstSeen.has(lower))
                emailFirstSeen.set(lower, next.url);
            }
            for (const c of parsed.contactHrefs) {
              contactCandidates.add(c);
            }

            pages++;
            if (next.depth < maxD) {
              const candidates = sortUrlsByCrawlPriority([
                ...new Set(parsed.internalHrefs),
              ]).filter((u) => !visited.has(this.normalizeVisitedKey(u)));
              for (const href of candidates) {
                if (!sameRegistrableDomain(href, siteRoot)) continue;
                queue.push({ url: href, depth: next.depth + 1 });
              }
            }
          } catch (err) {
            this.logger.warn(
              `Page error ${next.url}: ${err instanceof Error ? err.message : err}`,
            );
          }
        }
      } finally {
        await ctx.close().catch(() => undefined);
      }

      const emails = filterBusinessEmails([...emailFirstSeen.keys()]);
      const contactUrl = this.pickContactUrl(contactCandidates, siteRoot);
      if (emails.length === 0 && !contactUrl) {
        this.logger.debug(
          `No direct contact artifacts found for ${siteRoot}; storing basic lead data.`,
        );
      }

      const consentBasisUrl =
        emails.length > 0
          ? this.pickConsentUrl(emailFirstSeen, emails, siteRoot)
          : (contactUrl ?? siteRoot);
      const fallbackCompanyName = new URL(siteRoot).hostname.replace(
        /^www\./,
        '',
      );
      const companyName = this.resolveCompanyName(
        [options?.companyNameHint ?? '', ...companyNameCandidates],
        siteRoot,
        fallbackCompanyName,
      );
      const domain = registrableHost(siteRoot) || null;
      const initialSummary = snippets[0] || '';

      return {
        companyName,
        domain,
        emails,
        employeeCount: Number.isFinite(options?.employeeCountHint)
          ? Math.max(1, Math.trunc(Number(options?.employeeCountHint)))
          : undefined,
        consentBasisUrl,
        contactUrl,
        sourceUrl: options?.sourceUrl ?? seed.href,
        searchQuery: options?.searchQuery,
        initialSummary,
        location: options?.locationHint,
        industry: options?.industryHint,
        sourceType,
      };
    } finally {
      await browser?.close();
    }
  }

  private normalizeVisitedKey(url: string): string {
    try {
      const u = new URL(url);
      u.hash = '';
      u.pathname = u.pathname.replace(/\/$/, '') || '/';
      return u.href;
    } catch {
      return url;
    }
  }

  private pickConsentUrl(
    emailFirstSeen: Map<string, string>,
    businessEmails: string[],
    siteRoot: string,
  ): string {
    const pages = new Set<string>();
    for (const em of businessEmails) {
      const src = emailFirstSeen.get(em.toLowerCase());
      if (src) pages.add(src);
    }
    const ranked = [...pages].sort(
      (a, b) => this.pathRank(a) - this.pathRank(b),
    );
    return ranked[0] ?? siteRoot;
  }

  private pathRank(url: string): number {
    try {
      const p = new URL(url).pathname.toLowerCase();
      if (p.includes('contact')) return 0;
      if (p.includes('about')) return 1;
      if (p.includes('team')) return 2;
      return 5;
    } catch {
      return 99;
    }
  }

  private pickContactUrl(
    candidates: Set<string>,
    siteRoot: string,
  ): string | undefined {
    if (!candidates.size) return undefined;
    const ranked = [...candidates].sort(
      (a, b) => this.pathRank(a) - this.pathRank(b),
    );
    return ranked[0] ?? siteRoot;
  }
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
): Promise<T> {
  let handle: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    handle = setTimeout(() => reject(new Error('timeout')), timeoutMs);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (handle) clearTimeout(handle);
  }
}
