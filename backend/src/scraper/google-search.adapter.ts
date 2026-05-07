import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isBlockedContentDomain } from '../common/content-domain-blocklist';
import { LeadSourceType } from '../entities/enums';
import { WebsiteAdapter, type WebsiteLeadPayload } from './website.adapter';
import {
  SlidingWindowRateLimiter,
  clampInt,
  mapConcurrent,
} from './rate-limiter.util';

type CustomSearchItem = {
  title?: string;
  url?: string;
  link?: string;
  description?: string;
  snippet?: string;
  displayedUrl?: string;
  organicResults?: CustomSearchItem[];
};

@Injectable()
export class GoogleSearchAdapter {
  private readonly logger = new Logger(GoogleSearchAdapter.name);
  private readonly limiter: SlidingWindowRateLimiter;
  private readonly enabled: boolean;

  constructor(
    private readonly config: ConfigService,
    private readonly website: WebsiteAdapter,
  ) {
    this.enabled =
      String(
        this.config.get('SCRAPER_APIFY_GOOGLE_SEARCH_ENABLED') ?? 'true',
      ) !== 'false';
    const perMinute = clampInt(
      this.config.get('SCRAPER_APIFY_GOOGLE_SEARCH_RATE_PER_MIN'),
      45,
      1,
      2_000,
    );
    const minInterval = clampInt(
      this.config.get('SCRAPER_APIFY_GOOGLE_SEARCH_MIN_INTERVAL_MS'),
      750,
      0,
      60_000,
    );
    this.limiter = new SlidingWindowRateLimiter(perMinute, 60_000, minInterval);
  }

  private maxListings(): number {
    return clampInt(
      this.config.get('SCRAPER_APIFY_GOOGLE_SEARCH_MAX_RESULTS'),
      20,
      1,
      100,
    );
  }

  private maxPages(): number {
    return clampInt(
      this.config.get('SCRAPER_APIFY_GOOGLE_SEARCH_MAX_PAGES'),
      2,
      1,
      5,
    );
  }

  private requestTimeoutMs(): number {
    return clampInt(
      this.config.get('SCRAPER_APIFY_GOOGLE_SEARCH_TIMEOUT_MS'),
      10_000,
      3_000,
      90_000,
    );
  }

  private perListingCrawlTimeoutMs(): number {
    return clampInt(
      this.config.get('SCRAPER_APIFY_GOOGLE_SEARCH_CRAWL_TIMEOUT_MS'),
      6_000,
      2_000,
      60_000,
    );
  }

  private crawlConcurrency(): number {
    return clampInt(
      this.config.get('SCRAPER_APIFY_GOOGLE_SEARCH_CRAWL_CONCURRENCY'),
      4,
      1,
      12,
    );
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

  private querySuffix(): string {
    return (
      this.config.get<string>('SCRAPER_APIFY_GOOGLE_SEARCH_QUERY_SUFFIX') ??
      'company website'
    ).trim();
  }

  private searchPageSize(): number {
    return Math.max(1, Math.min(10, this.maxListings()));
  }

  private isBlockedHost(host: string): boolean {
    return [
      'google.',
      'gstatic.com',
      'youtube.com',
      'facebook.com',
      'instagram.com',
      'linkedin.com',
      'x.com',
      'twitter.com',
      'duckduckgo.com',
      'bing.com',
      'yahoo.com',
      'wikipedia.org',
      'reddit.com',
      'quora.com',
    ].some((domain) => host.includes(domain)) || isBlockedContentDomain(host);
  }

  private extractHost(url: string): string | null {
    try {
      return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
    } catch {
      return null;
    }
  }

  private toDisplayName(item: CustomSearchItem, fallbackUrl: string): string {
    const fromTitle = (item.title ?? '')
      .replace(
        /\s*[\-|\u2013|\u2014|\|]\s*google\s*(maps|search|results)?/i,
        '',
      )
      .replace(/\s*[\-|\u2013|\u2014|\|].*$/i, '')
      .trim();
    if (fromTitle) return fromTitle;

    const host = this.extractHost(fallbackUrl);
    if (!host) return 'Unknown business';
    const stem = host.replace(/\.[a-z]{2,}$/i, '');
    return stem.replace(/[.-]+/g, ' ').trim() || 'Unknown business';
  }

  private resolveCandidateWebsite(item: CustomSearchItem): string | null {
    const candidates = [item.url, item.link].filter(
      (value): value is string => !!value && value.trim().length > 0,
    );

    for (const raw of candidates) {
      const url = raw.trim();
      const host = this.extractHost(url);
      if (!host || this.isBlockedHost(host)) continue;
      return url;
    }

    return null;
  }

  private fallbackSourceUrl(item: CustomSearchItem): string | null {
    const raw = (item.url ?? item.link ?? '').trim();
    if (!raw) return null;
    try {
      return new URL(raw).href;
    } catch {
      return null;
    }
  }

  private buildSummary(query: string, item: CustomSearchItem): string {
    const snippet = (item.description ?? item.snippet ?? '').trim();
    if (!snippet) {
      return `Apify Google Search result captured for query: ${query}`;
    }
    return `Apify Google Search result captured for query: ${query} | ${snippet.slice(0, 300)}`;
  }

  /**
   * @param query free-text e.g. "wholesale apparel distributors Toronto"
   */
  async searchToLeads(query: string): Promise<WebsiteLeadPayload[]> {
    const q = query.trim();
    if (!q) return [];

    if (!this.enabled) {
      this.logger.warn(
        'Apify Google search source is disabled by SCRAPER_APIFY_GOOGLE_SEARCH_ENABLED=false',
      );
      return [];
    }

    const apifyToken = this.apifyToken();
    if (!apifyToken) {
      this.logger.warn(
        'APIFY_TOKEN is required for maps search source when using Apify Google Search scraper.',
      );
      return [];
    }

    const results = await this.searchCompanyCandidates(q, apifyToken);
    if (results.length === 0) {
      return [];
    }

    const leads = await mapConcurrent(
      results,
      this.crawlConcurrency(),
      async (item): Promise<WebsiteLeadPayload | null> => {
      const sourceUrl = this.fallbackSourceUrl(item);
      if (!sourceUrl) return null;

      const website = this.resolveCandidateWebsite(item);
      const companyName = this.toDisplayName(item, sourceUrl);
      const location = undefined;

      if (!website) {
        return {
          companyName,
          domain: null,
          emails: [],
          consentBasisUrl: sourceUrl,
          sourceUrl,
          initialSummary: this.buildSummary(q, item),
          location,
          sourceType: LeadSourceType.GOOGLE_SEARCH,
          searchQuery: q,
        };
      }

      const crawled = await withTimeout(
        this.website.crawlFromSeed(website, {
          sourceType: LeadSourceType.GOOGLE_SEARCH,
          sourceUrl,
          searchQuery: q,
          companyNameHint: companyName,
          locationHint: location,
        }),
        this.perListingCrawlTimeoutMs(),
      ).catch(() => null);

      if (crawled) {
        return crawled;
      }

      return {
        companyName,
        domain: null,
        emails: [],
        consentBasisUrl: sourceUrl,
        sourceUrl,
        initialSummary: this.buildSummary(q, item),
        location,
        sourceType: LeadSourceType.GOOGLE_SEARCH,
        searchQuery: q,
      };
      },
    ).then((rows) => rows.filter((row): row is WebsiteLeadPayload => !!row));

    const seen = new Set<string>();
    const deduped: WebsiteLeadPayload[] = [];
    for (const lead of leads) {
      const key = `${(lead.domain ?? '').toLowerCase()}|${lead.companyName.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      deduped.push(lead);
    }

    this.logger.log(
      `Apify Google search query "${q}": candidates=${results.length}, leads=${deduped.length}`,
    );
    return deduped;
  }

  private async searchCompanyCandidates(
    query: string,
    apifyToken: string,
  ): Promise<CustomSearchItem[]> {
    const out: CustomSearchItem[] = [];
    const seen = new Set<string>();
    const q = `${query} ${this.querySuffix()}`.trim();
    const payload = await this.fetchApifyGoogleSearchResults(q, apifyToken);
    for (const item of payload) {
      const link = this.fallbackSourceUrl(item);
      if (!link || seen.has(link)) continue;
      seen.add(link);
      out.push(item);
      if (out.length >= this.maxListings()) break;
    }

    return out;
  }

  private async fetchApifyGoogleSearchResults(
    query: string,
    apifyToken: string,
  ): Promise<CustomSearchItem[]> {
    const actorPath = this.apifyGoogleSearchActorId().replace(/\//g, '~');
    const url = new URL(
      `https://api.apify.com/v2/acts/${actorPath}/run-sync-get-dataset-items`,
    );
    url.searchParams.set('token', apifyToken);
    url.searchParams.set('clean', 'true');
    url.searchParams.set('format', 'json');

    const input = {
      queries: query,
      maxPagesPerQuery: this.maxPages(),
      resultsPerPage: this.searchPageSize(),
      mobileResults: false,
      includeUnfilteredResults: false,
      saveHtml: false,
    };

    try {
      return await this.limiter.run(async () => {
        const res = await fetch(url, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(input),
          signal: AbortSignal.timeout(this.requestTimeoutMs()),
        });
        if (!res.ok) {
          const body = await res.text().catch(() => '');
          throw new Error(
            `Apify Google Search scraper HTTP ${res.status}: ${body.slice(0, 300)}`,
          );
        }
        const data = (await res.json()) as unknown;
        return this.normalizeApifyResults(data);
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(`Apify Google Search scraper request failed: ${message}`);
    }
  }

  private normalizeApifyResults(data: unknown): CustomSearchItem[] {
    if (!Array.isArray(data)) return [];

    const out: CustomSearchItem[] = [];
    for (const row of data) {
      if (!row || typeof row !== 'object') continue;
      const candidate = row as CustomSearchItem;

      if (Array.isArray(candidate.organicResults)) {
        for (const organic of candidate.organicResults) {
          if (!organic || typeof organic !== 'object') continue;
          out.push({
            title: organic.title,
            url: organic.url ?? organic.link,
            link: organic.link ?? organic.url,
            description: organic.description ?? organic.snippet,
            snippet: organic.snippet ?? organic.description,
            displayedUrl: organic.displayedUrl,
          });
        }
        continue;
      }

      out.push({
        title: candidate.title,
        url: candidate.url ?? candidate.link,
        link: candidate.link ?? candidate.url,
        description: candidate.description ?? candidate.snippet,
        snippet: candidate.snippet ?? candidate.description,
        displayedUrl: candidate.displayedUrl,
      });
    }

    return out;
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
