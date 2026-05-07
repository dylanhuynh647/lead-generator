import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LeadSourceType } from '../entities/enums';
import { ApolloCsvLookupService } from './apollo-csv-lookup.service';
import { WebsiteAdapter, type WebsiteLeadPayload } from './website.adapter';
import { clampInt, mapConcurrent } from './rate-limiter.util';

@Injectable()
export class DirectoryAdapter {
  private readonly logger = new Logger(DirectoryAdapter.name);

  constructor(
    private readonly apolloLookup: ApolloCsvLookupService,
    private readonly config: ConfigService,
    private readonly website: WebsiteAdapter,
  ) {}

  private maxMatches(): number {
    return Math.max(
      1,
      Math.min(
        250,
        Number(this.config.get('SCRAPER_APOLLO_MAX_MATCHES') ?? 20),
      ),
    );
  }

  private maxWebsiteCrawls(): number {
    return Math.max(
      0,
      Math.min(75, Number(this.config.get('SCRAPER_APOLLO_CRAWL_LIMIT') ?? 8)),
    );
  }

  private crawlTimeoutMs(): number {
    return Number(this.config.get('SCRAPER_APOLLO_CRAWL_TIMEOUT_MS') ?? 6_000);
  }

  private crawlConcurrency(): number {
    return clampInt(
      this.config.get('SCRAPER_APOLLO_CRAWL_CONCURRENCY'),
      4,
      1,
      12,
    );
  }

  private hostFrom(value: string | null | undefined): string | null {
    const raw = String(value ?? '').trim();
    if (!raw) return null;
    try {
      return new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`)
        .hostname.replace(/^www\./i, '')
        .toLowerCase();
    } catch {
      return null;
    }
  }

  private isDirectoryOrListingHost(value: string | null | undefined): boolean {
    const host = this.hostFrom(value);
    if (!host) return false;
    return /(apollo\.local|apollo\.io|linkedin\.com|facebook\.com|instagram\.com|yelp\.|yellowpages\.|411\.ca|bbb\.org|zoominfo\.com|crunchbase\.com|dnb\.com|opencorporates\.com|mapquest\.com|google\.com|bing\.com|duckduckgo\.com)/i.test(
      host,
    );
  }

  private sameCompanyHost(
    left: string | null | undefined,
    right: string | null | undefined,
  ): boolean {
    const a = this.hostFrom(left);
    const b = this.hostFrom(right);
    if (!a || !b) return false;
    const root = (host: string) => host.split('.').slice(-2).join('.');
    return root(a) === root(b);
  }

  async searchToLeads(query: string): Promise<WebsiteLeadPayload[]> {
    const q = query.trim();
    if (!q) return [];

    const matches = await this.apolloLookup.lookup(q, this.maxMatches());
    if (matches.length === 0) {
      this.logger.log(`Apollo lookup returned 0 matches for query: ${q}`);
      return [];
    }

    const crawlLimit = this.maxWebsiteCrawls();
    const crawlableIds = new Set(
      matches
        .filter(
          (match) =>
            match.website && !this.isDirectoryOrListingHost(match.website),
        )
        .slice(0, crawlLimit)
        .map((match) => match.id),
    );
    const crawlsUsed = crawlableIds.size;

    const leads = await mapConcurrent(
      matches,
      this.crawlConcurrency(),
      async (match): Promise<WebsiteLeadPayload> => {
      const fallback = this.buildFallbackLead(match, q);
      const website = match.website;
      if (
        !website ||
        !crawlableIds.has(match.id) ||
        this.isDirectoryOrListingHost(website)
      ) {
        return fallback;
      }

      const crawled = await withTimeout(
        this.website.crawlFromSeed(website, {
          sourceType: LeadSourceType.DIRECTORY,
          sourceUrl: fallback.sourceUrl,
          searchQuery: q,
          companyNameHint: match.companyName,
          locationHint: match.location,
          industryHint: match.industry,
          employeeCountHint: match.employeeCount,
        }),
        this.crawlTimeoutMs(),
      ).catch(() => null);

      if (!crawled) {
        return fallback;
      }

      if (
        match.domain &&
        crawled.domain &&
        !this.sameCompanyHost(match.domain, crawled.domain)
      ) {
        this.logger.debug(
          `Directory crawl domain mismatch for ${match.companyName}: match=${match.domain}, crawled=${crawled.domain}`,
        );
        return fallback;
      }

      if (!crawled.initialSummary) {
        crawled.initialSummary = fallback.initialSummary;
      }
      crawled.companyName = match.companyName;
      crawled.domain = match.domain ?? crawled.domain;
      crawled.sourceUrl = fallback.sourceUrl;
      crawled.consentBasisUrl = crawled.consentBasisUrl ?? fallback.sourceUrl;
      if (!crawled.employeeCount && match.employeeCount) {
        crawled.employeeCount = match.employeeCount;
      }
      return crawled;
      },
    );

    this.logger.log(
      `Apollo lookup for "${q}": matches=${matches.length}, websiteCrawls=${Math.min(crawlsUsed, crawlLimit)}, leads=${leads.length}`,
    );

    const seen = new Set<string>();
    const deduped: WebsiteLeadPayload[] = [];
    for (const lead of leads) {
      const key = `${(lead.domain ?? '').toLowerCase()}|${lead.companyName.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      deduped.push(lead);
    }

    return deduped;
  }

  async profileToLead(query: string): Promise<WebsiteLeadPayload | null> {
    const leads = await this.searchToLeads(query);
    return leads[0] ?? null;
  }

  private buildFallbackLead(
    match: {
      id: string;
      companyName: string;
      domain: string | null;
      website: string | null;
      employeeCount?: number;
      industry?: string;
      location?: string;
      sourceFile: string;
    },
    query: string,
  ): WebsiteLeadPayload {
    const sourceUrl =
      match.website && !this.isDirectoryOrListingHost(match.website)
        ? match.website
        : `https://apollo.local/company/${match.id}`;
    const summaryBits = [
      `Apollo CSV match for query: ${query}`,
      match.industry ? `Industry: ${match.industry}` : null,
      match.location ? `Location: ${match.location}` : null,
      match.employeeCount ? `Employees: ${match.employeeCount}` : null,
      `Source file: ${match.sourceFile}`,
    ].filter((part): part is string => !!part);

    return {
      companyName: match.companyName,
      domain: match.domain,
      emails: [],
      employeeCount: match.employeeCount,
      consentBasisUrl: sourceUrl,
      sourceUrl,
      searchQuery: query,
      initialSummary: summaryBits.join(' | '),
      location: match.location,
      industry: match.industry,
      sourceType: LeadSourceType.DIRECTORY,
    };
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
