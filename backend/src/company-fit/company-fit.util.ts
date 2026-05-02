import { createHash } from 'crypto';
import { HeadcountBand } from './company-fit.types';

const FREEMAIL_DOMAINS = new Set(
  [
    'gmail.com',
    'googlemail.com',
    'yahoo.com',
    'yahoo.co.uk',
    'hotmail.com',
    'outlook.com',
    'live.com',
    'msn.com',
    'icloud.com',
    'me.com',
    'aol.com',
    'protonmail.com',
    'proton.me',
    'pm.me',
    'mail.com',
    'gmx.com',
    'gmx.net',
    'hey.com',
    'zoho.com',
    'yandex.com',
  ].map((d) => d.toLowerCase()),
);

const DISPOSABLE_DOMAINS = new Set(
  [
    'mailinator.com',
    '10minutemail.com',
    'guerrillamail.com',
    'temp-mail.org',
    'yopmail.com',
    'trashmail.com',
    'sharklasers.com',
    'dispostable.com',
    'maildrop.cc',
    'getnada.com',
  ].map((d) => d.toLowerCase()),
);

const TWO_LEVEL_TLDS = new Set([
  'co.uk',
  'org.uk',
  'gov.uk',
  'ac.uk',
  'com.au',
  'net.au',
  'org.au',
  'co.nz',
  'com.br',
  'com.mx',
  'com.tr',
  'co.jp',
  'co.kr',
  'com.sg',
  'com.hk',
]);

export function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s./-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenize(value: string): string[] {
  const normalized = normalizeText(value);
  if (!normalized) return [];
  return normalized.split(/\s+/).filter(Boolean);
}

export function textIncludesTerm(text: string, term: string): boolean {
  const haystack = ` ${normalizeText(text)} `;
  const needle = ` ${normalizeText(term)} `;
  if (!needle.trim()) return false;
  return haystack.includes(needle.trim()) || haystack.includes(needle);
}

export function extractDomainFromEmail(address: string): string | null {
  const at = address.lastIndexOf('@');
  if (at < 0) return null;
  const domain = address
    .slice(at + 1)
    .trim()
    .toLowerCase();
  return domain || null;
}

export function canonicalRootDomain(input: string): string {
  const domain = input
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .split('/')[0]
    .split(':')[0];

  const pieces = domain.split('.').filter(Boolean);
  if (pieces.length <= 2) return pieces.join('.');

  const lastTwo = pieces.slice(-2).join('.');
  const lastThree = pieces.slice(-3).join('.');
  if (TWO_LEVEL_TLDS.has(lastTwo)) {
    return lastThree;
  }

  return lastTwo;
}

export function isFreemailDomain(domain: string): boolean {
  return FREEMAIL_DOMAINS.has(domain.toLowerCase());
}

export function isDisposableDomain(domain: string): boolean {
  return DISPOSABLE_DOMAINS.has(domain.toLowerCase());
}

export function confidenceRound(value: number): number {
  return Math.max(0, Math.min(1, Number(value.toFixed(4))));
}

export function scoreRound(value: number): number {
  return Math.max(0, Math.min(1, Number(value.toFixed(4))));
}

export function scoreBand(
  score: number,
): 'Strong Fit' | 'Good Fit' | 'Weak Fit' | 'Poor Fit' {
  if (score >= 0.8) return 'Strong Fit';
  if (score >= 0.6) return 'Good Fit';
  if (score >= 0.4) return 'Weak Fit';
  return 'Poor Fit';
}

export function hashKey(value: string): string {
  return createHash('sha1').update(value).digest('hex');
}

export function normalizeHeadcountBand(
  headcount: number | null,
): HeadcountBand {
  if (!headcount || headcount <= 0) return 'unknown';
  if (headcount <= 10) return '1-10';
  if (headcount <= 50) return '11-50';
  if (headcount <= 200) return '51-200';
  if (headcount <= 1000) return '201-1000';
  return '1000+';
}

export function parseFundingStage(
  text: string,
):
  | 'Pre-seed'
  | 'Seed'
  | 'Series A'
  | 'Series B'
  | 'Series C+'
  | 'Public'
  | null {
  const v = normalizeText(text);
  if (!v) return null;
  if (/(pre[-\s]?seed)/.test(v)) return 'Pre-seed';
  if (/\bseed\b/.test(v)) return 'Seed';
  if (/series\s*a/.test(v)) return 'Series A';
  if (/series\s*b/.test(v)) return 'Series B';
  if (/series\s*c|series\s*d|series\s*e|series\s*f/.test(v)) return 'Series C+';
  if (/\bipo\b|public company|listed on/.test(v)) return 'Public';
  return null;
}

export function inferSeniority(
  displayName: string | null,
  text: string,
): 'executive' | 'director' | 'manager' | 'IC' {
  const combined = normalizeText(`${displayName ?? ''} ${text}`);
  if (
    /\b(ceo|cto|cfo|coo|chief|founder|owner|president|vp|vice president)\b/.test(
      combined,
    )
  ) {
    return 'executive';
  }
  if (/\bdirector\b/.test(combined)) return 'director';
  if (/\bmanager|head of|lead\b/.test(combined)) return 'manager';
  return 'IC';
}

export function semanticAlternates(term: string): string[] {
  const normalized = normalizeText(term);
  if (!normalized) return [];

  const alternates: Record<string, string[]> = {
    'inventory management': [
      'stock management',
      'inventory planning',
      'warehouse inventory',
    ],
    'order fulfillment': [
      'fulfillment operations',
      'shipping operations',
      'order processing',
    ],
    ecommerce: ['e-commerce', 'online retail', 'digital commerce'],
    logistics: ['supply chain', 'shipping', 'distribution'],
    wholesale: ['reseller', 'distributor', 'bulk buyer'],
  };

  return [normalized, ...(alternates[normalized] ?? [])];
}
