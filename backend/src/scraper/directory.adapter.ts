import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LeadSourceType } from '../entities/enums';
import { ApolloCsvLookupService } from './apollo-csv-lookup.service';
import { WebsiteAdapter, type WebsiteLeadPayload } from './website.adapter';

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
        Number(this.config.get('SCRAPER_APOLLO_MAX_MATCHES') ?? 50),
      ),
    );
  }

  private maxWebsiteCrawls(): number {
    return Math.max(
      0,
      Math.min(50, Number(this.config.get('SCRAPER_APOLLO_CRAWL_LIMIT') ?? 10)),
    );
  }

  private crawlTimeoutMs(): number {
    return Number(this.config.get('SCRAPER_APOLLO_CRAWL_TIMEOUT_MS') ?? 10_000);
  }

  async searchToLeads(query: string): Promise<WebsiteLeadPayload[]> {
    const q = query.trim();
    if (!q) return [];

    const matches = await this.apolloLookup.lookup(q, this.maxMatches());
    if (matches.length === 0) {
      this.logger.log(`Apollo lookup returned 0 matches for query: ${q}`);
      return [];
    }

    const leads: WebsiteLeadPayload[] = [];
    let crawlsUsed = 0;
    const crawlLimit = this.maxWebsiteCrawls();

    for (const match of matches) {
      const fallback = this.buildFallbackLead(match, q);
      const website = match.website;
      if (!website || crawlsUsed >= crawlLimit) {
        leads.push(fallback);
        continue;
      }

      crawlsUsed += 1;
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
        leads.push(fallback);
        continue;
      }

      if (!crawled.initialSummary) {
        crawled.initialSummary = fallback.initialSummary;
      }
      if (!crawled.employeeCount && match.employeeCount) {
        crawled.employeeCount = match.employeeCount;
      }
      leads.push(crawled);
    }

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
      match.website ?? `https://apollo.local/company/${match.id}`;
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
