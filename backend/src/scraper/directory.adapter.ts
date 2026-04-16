import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { chromium, type Browser } from 'playwright';
import { LeadSourceType } from '../entities/enums';
import { ScraperService } from './scraper.service';
import { WebsiteAdapter, type WebsiteLeadPayload } from './website.adapter';

const CRUNCHBASE_ORG = 'https://www.crunchbase.com/organization/';

@Injectable()
export class DirectoryAdapter {
  private readonly logger = new Logger(DirectoryAdapter.name);

  constructor(
    private readonly scraper: ScraperService,
    private readonly config: ConfigService,
    private readonly website: WebsiteAdapter,
  ) {}

  private navTimeout(): number {
    return Number(this.config.get('SCRAPER_PLAYWRIGHT_TIMEOUT_MS') ?? 60_000);
  }

  private crawlTimeoutMs(): number {
    return Number(this.config.get('SCRAPER_DIRECTORY_CRAWL_TIMEOUT_MS') ?? 12_000);
  }

  /**
   * @param query Full profile URL, or Crunchbase org slug (e.g. `acme-corp`), or path `organization/acme-corp`.
   */
  async profileToLead(query: string): Promise<WebsiteLeadPayload | null> {
    const profileUrl = this.resolveProfileUrl(query.trim());
    if (!profileUrl) {
      this.logger.warn(`Could not resolve directory profile from query: ${query}`);
      return null;
    }

    const compliance = await this.scraper.isWebsiteCrawlAllowed(profileUrl);
    if (!compliance.allowed) {
      this.logger.warn(`Policy check blocked directory profile (${compliance.reason}): ${profileUrl}`);
      return null;
    }

    let browser: Browser | undefined;
    const ua = this.scraper.getUserAgent();

    try {
      browser = await chromium.launch({
        headless: true,
        args: ['--disable-dev-shm-usage', '--no-sandbox', '--disable-gpu'],
      });
      const ctx = await browser.newContext({
        userAgent: ua,
        locale: 'en-US',
      });
      let meta: {
        companyName: string;
        initialSummary: string;
        industry: string;
        location: string;
        website: string | null;
      };
      try {
      const page = await ctx.newPage();
      page.setDefaultTimeout(this.navTimeout());

      await this.scraper.perDomainDelay();
      await page.goto(profileUrl, { waitUntil: 'domcontentloaded', timeout: this.navTimeout() });
      await sleep(2500);

      meta = await page.evaluate(() => {
        const ogTitle = document.querySelector('meta[property="og:title"]')?.getAttribute('content')?.trim();
        const ogDesc =
          document.querySelector('meta[property="og:description"]')?.getAttribute('content')?.trim() || '';
        const h1 = document.querySelector('h1')?.textContent?.trim();

        const cbLink = (s: string) => /crunchbase\.com|linkedin\.com|facebook\.com|twitter\.com|x\.com/i.test(s);

        let website: string | null = null;
        for (const a of document.querySelectorAll<HTMLAnchorElement>('a[href^="http"]')) {
          const h = a.href;
          if (!h || cbLink(h)) continue;
          const text = (a.textContent || '').toLowerCase();
          const aria = (a.getAttribute('aria-label') || '').toLowerCase();
          if (
            text.includes('website') ||
            aria.includes('website') ||
            a.closest('[data-field="website"]') ||
            a.getAttribute('data-control-name') === 'website'
          ) {
            website = h;
            break;
          }
        }
        if (!website) {
          for (const a of document.querySelectorAll<HTMLAnchorElement>('a[href^="http"]')) {
            const h = a.href;
            if (h && !cbLink(h)) {
              try {
                const u = new URL(h);
                if (u.protocol === 'http:' || u.protocol === 'https:') {
                  website = h;
                  break;
                }
              } catch {
                /* skip */
              }
            }
          }
        }

        const industry =
          document.querySelector('[class*="identifier"]')?.textContent?.trim() ||
          document.querySelector('[data-field="categories"]')?.textContent?.trim() ||
          '';

        const location =
          document.querySelector('[data-field="location_identifiers"]')?.textContent?.trim() ||
          '';

        return {
          companyName: h1 || ogTitle || '',
          initialSummary: ogDesc,
          industry,
          location,
          website,
        };
      });
      } finally {
        await ctx.close().catch(() => undefined);
      }

      if (!meta.website) {
        this.logger.warn(`No external website found on directory profile: ${profileUrl}`);
        return null;
      }

      const companyName = meta.companyName || 'Company';
      const siteLead = await withTimeout(
        this.website.crawlFromSeed(meta.website, {
          sourceType: LeadSourceType.DIRECTORY,
          sourceUrl: profileUrl,
          searchQuery: query,
          companyNameHint: companyName,
          locationHint: meta.location || undefined,
          industryHint: meta.industry || undefined,
        }),
        this.crawlTimeoutMs(),
      ).catch(() => null);

      if (!siteLead) {
        return {
          companyName,
          domain: null,
          emails: [],
          consentBasisUrl: profileUrl,
          sourceUrl: profileUrl,
          searchQuery: query,
          initialSummary: meta.initialSummary || `Directory profile captured for query: ${query}`,
          location: meta.location || undefined,
          industry: meta.industry || undefined,
          sourceType: LeadSourceType.DIRECTORY,
        };
      }

      if (meta.initialSummary && !siteLead.initialSummary) {
        siteLead.initialSummary = meta.initialSummary;
      }

      return siteLead;
    } finally {
      await browser?.close();
    }
  }

  private resolveProfileUrl(query: string): string | null {
    if (!query) return null;
    if (/^https?:\/\//i.test(query)) {
      try {
        return new URL(query).href;
      } catch {
        return null;
      }
    }
    if (query.startsWith('organization/')) {
      return `https://www.crunchbase.com/${query.replace(/^\//, '')}`;
    }
    const slug = query.replace(/^\/+/, '').replace(/\/+$/, '');
    if (/^[a-z0-9-]+$/i.test(slug)) {
      return `${CRUNCHBASE_ORG}${slug}`;
    }
    return null;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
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
