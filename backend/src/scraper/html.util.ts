import { load } from 'cheerio';
import { extractEmailsFromText, extractEmailsFromMailtoHrefs, isLikelyScrapedEmail } from './extract-emails';
import { normalizeHref, pathPriority, sameRegistrableDomain } from './url.util';

export type PageParseResult = {
  description: string;
  emails: string[];
  internalHrefs: string[];
  contactHrefs: string[];
};

export function parseHtmlPage(html: string, pageUrl: string, siteRootUrl: string): PageParseResult {
  const $ = load(html);
  const description =
    $('meta[property="og:description"]').attr('content')?.trim() ||
    $('meta[name="description"]').attr('content')?.trim() ||
    '';

  const title = $('title').first().text().trim();
  const bodyText = $('body').text() || '';
  const rawEmails = new Set<string>();
  for (const e of extractEmailsFromText(bodyText)) rawEmails.add(e.toLowerCase());
  for (const e of extractEmailsFromText(title)) rawEmails.add(e.toLowerCase());
  for (const e of extractEmailsFromMailtoHrefs(html)) rawEmails.add(e.toLowerCase());
  $('a[href^="mailto:"]').each((_, el) => {
    const h = $(el).attr('href');
    if (h) {
      const addr = h.replace(/^mailto:/i, '').split('?')[0]?.trim();
      if (addr && isLikelyScrapedEmail(addr)) rawEmails.add(addr.toLowerCase());
    }
  });

  const internalHrefs: string[] = [];
  const contactHrefs: string[] = [];
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href');
    const abs = normalizeHref(pageUrl, href);
    if (!abs) return;
    if (!sameRegistrableDomain(abs, siteRootUrl)) return;
    internalHrefs.push(abs);

    const label = (`${$(el).text()} ${$(el).attr('aria-label') ?? ''}`).toLowerCase();
    if (/contact|get in touch|reach us|support/i.test(label) || /\/(contact|support)\b/i.test(abs)) {
      contactHrefs.push(abs);
    }
  });

  return {
    description,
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
