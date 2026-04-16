const EMAIL_RE =
  /[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}/gi;

const FILE_LIKE_TLDS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'svg',
  'bmp',
  'ico',
  'tif',
  'tiff',
  'pdf',
  'doc',
  'docx',
  'xls',
  'xlsx',
  'ppt',
  'pptx',
  'zip',
  'rar',
  '7z',
  'tar',
  'gz',
  'mp3',
  'mp4',
  'mov',
  'avi',
  'webm',
  'js',
  'css',
  'json',
  'xml',
]);

function normalizeCandidate(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^["'([{<]+/, '')
    .replace(/["')}>,;:.!?]+$/, '');
}

export function isLikelyScrapedEmail(value: string): boolean {
  const email = normalizeCandidate(value);
  if (!email) return false;
  if (email.includes('/') || email.includes('\\')) return false;

  const at = email.indexOf('@');
  if (at <= 0 || at !== email.lastIndexOf('@')) return false;

  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  if (!local || !domain || domain.startsWith('.') || domain.endsWith('.')) return false;
  if (domain.includes('..')) return false;

  const parts = domain.split('.').filter(Boolean);
  if (parts.length < 2) return false;
  const tld = parts[parts.length - 1];
  if (FILE_LIKE_TLDS.has(tld)) return false;

  return /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email);
}

export function extractEmailsFromText(text: string): string[] {
  if (!text) return [];
  const matches = text.match(EMAIL_RE);
  if (!matches) return [];

  const out: string[] = [];
  const seen = new Set<string>();
  for (const match of matches) {
    const normalized = normalizeCandidate(match);
    if (!isLikelyScrapedEmail(normalized)) continue;
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
  }
  return out;
}

export function extractEmailsFromMailtoHrefs(html: string): string[] {
  const out: string[] = [];
  const re = /mailto:([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})/gi;
  const seen = new Set<string>();
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const normalized = normalizeCandidate(m[1]);
    if (!isLikelyScrapedEmail(normalized)) continue;
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
  }
  return out;
}
