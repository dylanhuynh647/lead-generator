import { assessEmailAddress } from './email-validation';

const FREE_EMAIL_DOMAINS = new Set(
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
    'mac.com',
    'aol.com',
    'protonmail.com',
    'proton.me',
    'pm.me',
    'zoho.com',
    'yandex.com',
    'mail.com',
    'gmx.com',
    'gmx.net',
    'hey.com',
  ].map((d) => d.toLowerCase()),
);

const RESERVED_OR_FAKE_DOMAINS = new Set(
  [
    'example.com',
    'example.org',
    'example.net',
    'example.edu',
    'test.com',
    'invalid',
    'localhost',
  ].map((d) => d.toLowerCase()),
);

export function extractEmailDomain(email: string): string | null {
  const assessment = assessEmailAddress(email);
  if (!assessment.normalized || assessment.validity === 'invalid') return null;

  const at = assessment.normalized.indexOf('@');
  if (at === -1) return null;
  return assessment.normalized.slice(at + 1);
}

export function isBusinessEmail(email: string): boolean {
  const domain = extractEmailDomain(email);
  if (!domain) return false;
  if (RESERVED_OR_FAKE_DOMAINS.has(domain)) return false;
  if (domain.endsWith('.example')) return false;
  return !FREE_EMAIL_DOMAINS.has(domain);
}

export function filterBusinessEmails(emails: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];

  for (const raw of emails) {
    const assessment = assessEmailAddress(raw);
    if (!assessment.normalized || assessment.validity === 'invalid') continue;
    if (seen.has(assessment.normalized)) continue;
    if (!isBusinessEmail(assessment.normalized)) continue;
    seen.add(assessment.normalized);
    out.push(assessment.normalized);
  }

  return out;
}

function hostnameFrom(value: string | null | undefined): string | null {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    return new URL(withScheme).hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return null;
  }
}

function registrableDomain(host: string): string {
  const parts = host
    .toLowerCase()
    .replace(/^www\./, '')
    .split('.')
    .filter(Boolean);
  if (parts.length <= 2) return parts.join('.');
  const secondLevelSuffixes = new Set(['co', 'com', 'net', 'org', 'ac', 'gov']);
  const lastTwo = parts.slice(-2);
  if (secondLevelSuffixes.has(lastTwo[0]) && parts.length >= 3) {
    return parts.slice(-3).join('.');
  }
  return lastTwo.join('.');
}

export function filterCompanyBusinessEmails(
  emails: string[],
  companyDomainOrUrl?: string | null,
): string[] {
  const businessEmails = filterBusinessEmails(emails);
  const host = hostnameFrom(companyDomainOrUrl);
  if (!host) return businessEmails;

  const companyRoot = registrableDomain(host);
  return businessEmails.filter((email) => {
    const emailDomain = extractEmailDomain(email);
    if (!emailDomain) return false;
    const emailRoot = registrableDomain(emailDomain);
    return emailRoot === companyRoot || emailDomain.endsWith(`.${companyRoot}`);
  });
}
