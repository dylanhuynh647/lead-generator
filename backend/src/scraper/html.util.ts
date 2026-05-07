import { load } from 'cheerio';
import {
  extractEmailsFromText,
  extractEmailsFromMailtoHrefs,
} from './extract-emails';
import { normalizeHref, pathPriority, sameRegistrableDomain } from './url.util';

export type PageParseResult = {
  description: string;
  title: string;
  companyNameCandidates: string[];
  emails: string[];
  internalHrefs: string[];
  contactHrefs: string[];
};

function collectJsonLdNames(value: unknown, names: Set<string>): void {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) collectJsonLdNames(item, names);
    return;
  }

  const record = value as Record<string, unknown>;
  const type = Array.isArray(record['@type'])
    ? record['@type'].join(' ')
    : String(record['@type'] ?? '');
  const isCompanyType =
    /(Organization|LocalBusiness|Corporation|Store|Restaurant|ProfessionalService)/i.test(
      type,
    );
  const name = typeof record.name === 'string' ? record.name.trim() : '';
  if (isCompanyType && name) names.add(name);

  collectJsonLdNames(record.publisher, names);
  collectJsonLdNames(record.author, names);
  collectJsonLdNames(record.mainEntity, names);
  collectJsonLdNames(record['@graph'], names);
}

export function parseHtmlPage(
  html: string,
  pageUrl: string,
  siteRootUrl: string,
): PageParseResult {
  const $ = load(html);
  const description =
    $('meta[property="og:description"]').attr('content')?.trim() ||
    $('meta[name="description"]').attr('content')?.trim() ||
    '';

  const title = $('title').first().text().trim();
  const companyNameCandidates = new Set<string>();
  const siteName = $('meta[property="og:site_name"]').attr('content')?.trim();
  const appName = $('meta[name="application-name"]').attr('content')?.trim();
  const appleTitle = $('meta[name="apple-mobile-web-app-title"]')
    .attr('content')
    ?.trim();
  if (siteName) companyNameCandidates.add(siteName);
  if (appName) companyNameCandidates.add(appName);
  if (appleTitle) companyNameCandidates.add(appleTitle);
  if (title) companyNameCandidates.add(title);
  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).contents().text().trim();
    if (!raw) return;
    try {
      collectJsonLdNames(JSON.parse(raw), companyNameCandidates);
    } catch {
      // Ignore malformed JSON-LD; the rest of the page can still provide useful signals.
    }
  });

  const bodyText = $('body').text() || '';
  const rawEmails = new Set<string>();
  for (const e of extractEmailsFromText(bodyText))
    rawEmails.add(e.toLowerCase());
  for (const e of extractEmailsFromText(title)) rawEmails.add(e.toLowerCase());
  for (const e of extractEmailsFromMailtoHrefs(html))
    rawEmails.add(e.toLowerCase());

  const internalHrefs: string[] = [];
  const contactHrefs: string[] = [];
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href');
    const abs = normalizeHref(pageUrl, href);
    if (!abs) return;
    if (!sameRegistrableDomain(abs, siteRootUrl)) return;
    internalHrefs.push(abs);

    const label =
      `${$(el).text()} ${$(el).attr('aria-label') ?? ''}`.toLowerCase();
    if (
      /contact|get in touch|reach us|support/i.test(label) ||
      /\/(contact|support)\b/i.test(abs)
    ) {
      contactHrefs.push(abs);
    }
  });

  return {
    description,
    title,
    companyNameCandidates: [...companyNameCandidates],
    emails: [...rawEmails],
    internalHrefs,
    contactHrefs,
  };
}

export function sortUrlsByCrawlPriority(urls: string[]): string[] {
  return [...urls].sort((a, b) => {
    try {
      const pa = pathPriority(new URL(a).pathname);
      const pb = pathPriority(new URL(b).pathname);
      if (pa !== pb) return pa - pb;
      return a.localeCompare(b);
    } catch {
      return 0;
    }
  });
}
