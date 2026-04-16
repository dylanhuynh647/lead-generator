import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { chromium, type Browser } from 'playwright';
import { LeadSourceType } from '../entities/enums';
import { ScraperService } from './scraper.service';
import { WebsiteAdapter, type WebsiteLeadPayload } from './website.adapter';

const MAPS_SEARCH_HOST = 'https://www.google.com';

@Injectable()
export class MapsAdapter {
  private readonly logger = new Logger(MapsAdapter.name);

  constructor(
    private readonly scraper: ScraperService,
    private readonly config: ConfigService,
    private readonly website: WebsiteAdapter,
  ) {}

  private maxListings(): number {
    return Math.max(1, Math.min(25, Number(this.config.get('SCRAPER_MAPS_MAX_RESULTS') ?? 12)));
  }

  private navTimeout(): number {
    return Number(this.config.get('SCRAPER_PLAYWRIGHT_TIMEOUT_MS') ?? 60_000);
  }

  private perListingCrawlTimeoutMs(): number {
    return Number(this.config.get('SCRAPER_MAPS_PER_LISTING_TIMEOUT_MS') ?? 12_000);
  }

  /**
   * @param query free-text e.g. "wholesale food distributors Toronto"
   */
  async searchToLeads(query: string): Promise<WebsiteLeadPayload[]> {
    const q = query.trim();
    if (!q) return [];

    const searchUrl = `${MAPS_SEARCH_HOST}/maps/search/${encodeURIComponent(q)}`;
    const compliance = await this.scraper.isWebsiteCrawlAllowed(searchUrl);
    if (!compliance.allowed) {
      this.logger.warn(`Policy check blocked Google Maps search (${compliance.reason}) — ${q}`);
      return [];
    }

    let browser: Browser | undefined;
    const leads: WebsiteLeadPayload[] = [];
    const ua = this.scraper.getUserAgent();
    const max = this.maxListings();

    try {
      browser = await chromium.launch({
        headless: true,
        args: ['--disable-dev-shm-usage', '--no-sandbox', '--disable-gpu'],
      });
      const ctx = await browser.newContext({
        userAgent: ua,
        locale: 'en-US',
      });
      try {
      const page = await ctx.newPage();
      page.setDefaultTimeout(this.navTimeout());

      await this.scraper.perDomainDelay();
      await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: this.navTimeout() });
      await sleep(3000);

      for (let scroll = 0; scroll < 4; scroll += 1) {
        await page.mouse.wheel(0, 900);
        await sleep(800);
      }

      const placeHrefs = await page.evaluate(() => {
        const seen = new Set<string>();
        const out: string[] = [];
        document.querySelectorAll('a[href*="/maps/place/"]').forEach((a) => {
          const href = (a as HTMLAnchorElement).href;
          if (!href || seen.has(href)) return;
          seen.add(href);
          out.push(href);
        });
        return out;
      });

      const uniquePlaces = placeHrefs.slice(0, max);
      this.logger.log(`Maps search "${q}": ${uniquePlaces.length} place URLs (cap ${max})`);

      for (const placeUrl of uniquePlaces) {
        await this.scraper.perDomainDelay();
        if (!(await this.scraper.isUrlAllowedByRobots(placeUrl))) continue;

        try {
          await page.goto(placeUrl, { waitUntil: 'domcontentloaded', timeout: this.navTimeout() });
          await sleep(2000);

          const extracted = await page.evaluate(() => {
            const name =
              document.querySelector('h1')?.textContent?.trim() ||
              document.querySelector('[data-attrid="title"]')?.textContent?.trim() ||
              '';

            const addressBtn = document.querySelector('button[data-item-id="address"]');
            const location =
              addressBtn?.getAttribute('aria-label')?.replace(/^Address:\s*/i, '').trim() ||
              '';

            let website: string | null = null;
            const candidates = Array.from(
              document.querySelectorAll<HTMLAnchorElement>('a[href^="http"]'),
            );
            const blocked = /google\.|gstatic\.|youtube\.|facebook\.|instagram\.|linkedin\.|twitter\.|x\.com/i;
            for (const a of candidates) {
              const h = a.href;
              const label = (a.getAttribute('aria-label') || a.textContent || '').toLowerCase();
              if (!h || blocked.test(h)) continue;
              if (
                label.includes('website') ||
                a.getAttribute('data-tooltip')?.toLowerCase().includes('website') ||
                a.getAttribute('data-item-id') === 'authority'
              ) {
                website = h;
                break;
              }
            }
            if (!website) {
              for (const a of candidates) {
                const h = a.href;
                if (!h || blocked.test(h)) continue;
                try {
                  const host = new URL(h).hostname;
                  if (!/google\./i.test(host)) {
                    website = h;
                    break;
                  }
                } catch {
                  /* skip */
                }
              }
            }
            return { name, location, website };
          });

          const companyName = extracted.name || registrableNameFromUrl(placeUrl);
          if (!extracted.website) {
            this.logger.debug(`No website for Maps listing: ${companyName} — saving basic lead`);
            leads.push({
              companyName,
              domain: null,
              emails: [],
              consentBasisUrl: placeUrl,
              sourceUrl: placeUrl,
              initialSummary: `Google Maps listing captured for query: ${q}`,
              location: extracted.location || undefined,
              sourceType: LeadSourceType.GOOGLE_MAPS,
            });
            continue;
          }

          const boundedLead = await withTimeout(
            this.website.crawlFromSeed(extracted.website, {
              sourceType: LeadSourceType.GOOGLE_MAPS,
              sourceUrl: placeUrl,
              searchQuery: q,
              companyNameHint: companyName,
              locationHint: extracted.location || undefined,
            }),
            this.perListingCrawlTimeoutMs(),
          ).catch(() => null);
          if (boundedLead) {
            leads.push(boundedLead);
          } else {
            leads.push({
              companyName,
              domain: null,
              emails: [],
              consentBasisUrl: placeUrl,
              sourceUrl: placeUrl,
              initialSummary: `Google Maps listing captured for query: ${q}`,
              location: extracted.location || undefined,
              sourceType: LeadSourceType.GOOGLE_MAPS,
            });
          }
        } catch (err) {
          this.logger.warn(`Maps place scrape failed: ${err instanceof Error ? err.message : err}`);
        }
      }
      } finally {
        await ctx.close().catch(() => undefined);
      }
    } finally {
      await browser?.close();
    }

    return leads;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function registrableNameFromUrl(placeUrl: string): string {
  try {
    const u = new URL(placeUrl);
    const path = decodeURIComponent(u.pathname);
    const m = path.match(/\/place\/([^/]+)/);
    if (m) return m[1].replace(/\+/g, ' ').trim();
  } catch {
    /* skip */
  }
  return 'Unknown business';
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
