const BLOCKED_EXACT_HOSTS = new Set([
  'apps.apple.com',
  'dictionary.cambridge.org',
  'en.wikipedia.org',
  'play.google.com',
  'simple.wikipedia.org',
]);

const BLOCKED_DOMAIN_SUFFIXES = [
  'agoda.com',
  'airbnb.com',
  'britannica.com',
  'booking.com',
  'chinadragontravel.com',
  'collinsdictionary.com',
  'commonwealthautism.org',
  'daytonhoopla.com',
  'dbpedia.org',
  'dictionary.com',
  'encyclopedia.com',
  'expedia.com',
  'factsanddetails.com',
  'facebook.com',
  'fb.com',
  'fb.watch',
  'fodors.com',
  'frommers.com',
  'getyourguide.com',
  'hotels.com',
  'instagram.com',
  'kayak.com',
  'linkedin.com',
  'lonelyplanet.com',
  'merriam-webster.com',
  'nextias.com',
  'newworldencyclopedia.org',
  'orbitz.com',
  'oxfordlearnersdictionaries.com',
  'pinterest.com',
  'priceline.com',
  'reddit.com',
  'skyscanner.com',
  'surgicalmart.com',
  'thefreedictionary.com',
  'thesaurus.com',
  'threads.net',
  'tiktok.com',
  'trip.com',
  'tripadvisor.com',
  'travelocity.com',
  'trivago.com',
  'viator.com',
  'vocabulary.com',
  'vrbo.com',
  'wikidata.org',
  'wikipedia.org',
  'wiktionary.org',
  'wordreference.com',
  'worldatlas.com',
  'x.com',
  'yourdictionary.com',
  'youtube.com',
  'kotaku.com',
  'techspot.com',
];

export function hostnameFromUrlOrDomain(value: string | null | undefined): string | null {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  try {
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw)
      ? raw
      : `https://${raw}`;
    return new URL(withScheme).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    const domain = raw
      .replace(/^www\./i, '')
      .replace(/\/.*$/g, '')
      .toLowerCase();
    return /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/i.test(domain) ? domain : null;
  }
}

export function isBlockedContentDomain(value: string | null | undefined): boolean {
  const host = hostnameFromUrlOrDomain(value);
  if (!host) return false;
  if (BLOCKED_EXACT_HOSTS.has(host)) return true;
  return BLOCKED_DOMAIN_SUFFIXES.some(
    (domain) => host === domain || host.endsWith(`.${domain}`),
  );
}

export const isDictionaryOrEncyclopediaDomain = isBlockedContentDomain;
