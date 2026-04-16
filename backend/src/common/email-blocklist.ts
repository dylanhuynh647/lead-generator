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
  const trimmed = email.trim().toLowerCase();
  const at = trimmed.indexOf('@');
  if (at === -1) return null;
  return trimmed.slice(at + 1);
}

export function isBusinessEmail(email: string): boolean {
  const domain = extractEmailDomain(email);
  if (!domain) return false;
  if (RESERVED_OR_FAKE_DOMAINS.has(domain)) return false;
  if (domain.endsWith('.example')) return false;
  return !FREE_EMAIL_DOMAINS.has(domain);
}

export function filterBusinessEmails(emails: string[]): string[] {
  return [...new Set(emails.map((e) => e.trim().toLowerCase()))].filter(isBusinessEmail);
}
