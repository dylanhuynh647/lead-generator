import { ProductProfile } from '../entities/product-profile.entity';

const ONTARIO_CITY_SIGNALS =
  /\b(toronto|mississauga|brampton|hamilton|ottawa|london\s*,?\s*(on|ontario)?|kitchener|waterloo|windsor|markham|vaughan|richmond hill|oakville|burlington|scarborough|etobicoke|north york|guelph|cambridge|kingston|oshawa|barrie|sudbury|thunder bay)\b/i;

const ONTARIO_REGION_SIGNAL =
  /(\bontario\b|\bon,\s*canada\b|,\s*on\b)/i;

const CANADA_SIGNAL = /\b(canada|canadian)\b/i;

const NON_CANADA_SIGNAL =
  /\b(united states|usa|u\.s\.a\.|us\b|california|new york|florida|texas|illinois|pennsylvania|ohio|michigan|georgia|north carolina|new jersey|belgium|brussels|france|germany|italy|spain|netherlands|amsterdam|paris|berlin|madrid|rome|europe|eu\b|uk\b|united kingdom|england|scotland|ireland|australia|india|china|mexico)\b/i;

const NON_US_SIGNAL =
  /\b(canada|canadian|ontario|toronto|mississauga|brampton|hamilton|ottawa|belgium|brussels|france|germany|italy|spain|netherlands|europe|eu\b|uk\b|united kingdom|england|australia|india|china|mexico)\b/i;

function normalize(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function regionParts(region: string): string[] {
  return region
    .split(',')
    .map((part) => normalize(part))
    .filter((part) => part.length > 0);
}

function hasWholeTerm(text: string, term: string): boolean {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|\\b)${escaped}(\\b|$)`, 'i').test(text);
}

function matchesOntarioRegion(location: string): boolean {
  if (NON_CANADA_SIGNAL.test(location)) return false;
  return (
    ONTARIO_REGION_SIGNAL.test(location) ||
    ONTARIO_CITY_SIGNALS.test(location) ||
    (CANADA_SIGNAL.test(location) && ONTARIO_CITY_SIGNALS.test(location))
  );
}

function matchesGenericRegion(location: string, region: string): boolean {
  const parts = regionParts(region);
  if (!parts.length) return true;

  if (hasWholeTerm(location, normalize(region))) return true;

  const targetCountry = parts.at(-1) ?? '';
  if (/canada|canadian/.test(targetCountry) && NON_CANADA_SIGNAL.test(location)) {
    return false;
  }
  if (
    /(united states|usa|u\.s\.a\.|us)/.test(targetCountry) &&
    NON_US_SIGNAL.test(location)
  ) {
    return false;
  }

  const substantiveParts = parts.filter(
    (part) =>
      !/^(canada|canadian|united states|usa|u\.s\.a\.|us)$/.test(part),
  );

  if (!substantiveParts.length) {
    return hasWholeTerm(location, targetCountry);
  }

  return substantiveParts.some((part) => hasWholeTerm(location, part));
}

function hostnameFrom(value: string | null | undefined): string | null {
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

function hasCanadianDomainSignal(
  evidence?: {
    domain?: string | null;
    sourceUrl?: string | null;
    contactUrl?: string | null;
  } | null,
): boolean {
  const hosts = [
    hostnameFrom(evidence?.domain),
    hostnameFrom(evidence?.sourceUrl),
    hostnameFrom(evidence?.contactUrl),
  ].filter((host): host is string => !!host);

  return hosts.some((host) => host === 'ca' || host.endsWith('.ca'));
}

function targetsCanada(regions: string[]): boolean {
  return regions.some((region) => /\b(canada|canadian|ontario)\b/i.test(region));
}

export function matchesTargetRegion(
  location: string | null | undefined,
  profile: Pick<ProductProfile, 'targetRegions'> | null,
  evidence?: {
    domain?: string | null;
    sourceUrl?: string | null;
    contactUrl?: string | null;
  } | null,
): boolean {
  const regions = (profile?.targetRegions ?? [])
    .map((region) => region.trim())
    .filter(Boolean);
  if (!regions.length) return true;

  const loc = normalize(location ?? '');
  if (!loc) return targetsCanada(regions) && hasCanadianDomainSignal(evidence);

  return regions.some((region) => {
    const normalizedRegion = normalize(region);
    if (normalizedRegion.includes('ontario')) {
      return matchesOntarioRegion(loc);
    }
    return matchesGenericRegion(loc, region);
  });
}
