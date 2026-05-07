const STRICT_EMAIL_RE =
  /^[a-z0-9](?:[a-z0-9._%+-]{0,62}[a-z0-9])?@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

const RELAXED_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const FILE_LIKE_TLDS = new Set(
  [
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
  ].map((v) => v.toLowerCase()),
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
  ].map((v) => v.toLowerCase()),
);

export type EmailValidity = 'valid' | 'looks-valid' | 'invalid';

export type EmailAssessment = {
  input: string;
  normalized: string | null;
  validity: EmailValidity;
  reason:
    | 'empty'
    | 'shape'
    | 'path_or_slash'
    | 'at_symbol'
    | 'domain_shape'
    | 'dot_sequence'
    | 'length'
    | 'label_shape'
    | 'reserved_domain'
    | 'file_like_tld'
    | 'strict_shape'
    | 'long_tld'
    | 'ok';
};

export function normalizeEmailCandidate(value: string): string | null {
  if (!value) return null;
  let out = value.trim();
  if (!out) return null;

  out = out.replace(/^mailto:/i, '');
  const queryIdx = out.indexOf('?');
  if (queryIdx >= 0) out = out.slice(0, queryIdx);

  try {
    out = decodeURIComponent(out);
  } catch {
    // Keep original value if it is not URI-encoded.
  }

  out = out
    .trim()
    .toLowerCase()
    .replace(/^["'([{<]+/, '')
    .replace(/["')\]}>;,.:!?]+$/, '');

  return out || null;
}

export function assessEmailAddress(value: string): EmailAssessment {
  const normalized = normalizeEmailCandidate(value);
  if (!normalized) {
    return {
      input: value,
      normalized: null,
      validity: 'invalid',
      reason: 'empty',
    };
  }

  if (!RELAXED_EMAIL_RE.test(normalized)) {
    return { input: value, normalized, validity: 'invalid', reason: 'shape' };
  }

  if (normalized.includes('/') || normalized.includes('\\')) {
    return {
      input: value,
      normalized,
      validity: 'invalid',
      reason: 'path_or_slash',
    };
  }

  const at = normalized.indexOf('@');
  if (at <= 0 || at !== normalized.lastIndexOf('@')) {
    return {
      input: value,
      normalized,
      validity: 'invalid',
      reason: 'at_symbol',
    };
  }

  const local = normalized.slice(0, at);
  const domain = normalized.slice(at + 1);
  if (!local || !domain || domain.startsWith('.') || domain.endsWith('.')) {
    return {
      input: value,
      normalized,
      validity: 'invalid',
      reason: 'domain_shape',
    };
  }

  if (local.includes('..') || domain.includes('..')) {
    return {
      input: value,
      normalized,
      validity: 'invalid',
      reason: 'dot_sequence',
    };
  }

  if (local.length > 64 || domain.length > 253 || normalized.length > 320) {
    return { input: value, normalized, validity: 'invalid', reason: 'length' };
  }

  const labels = domain.split('.').filter(Boolean);
  if (labels.length < 2) {
    return {
      input: value,
      normalized,
      validity: 'invalid',
      reason: 'domain_shape',
    };
  }

  if (labels.some((part) => part.startsWith('-') || part.endsWith('-'))) {
    return {
      input: value,
      normalized,
      validity: 'invalid',
      reason: 'label_shape',
    };
  }

  if (RESERVED_OR_FAKE_DOMAINS.has(domain) || domain.endsWith('.example')) {
    return {
      input: value,
      normalized,
      validity: 'invalid',
      reason: 'reserved_domain',
    };
  }

  const tld = labels[labels.length - 1];
  if (!/^[a-z]{2,24}$/i.test(tld)) {
    return {
      input: value,
      normalized,
      validity: 'invalid',
      reason: 'domain_shape',
    };
  }
  if (FILE_LIKE_TLDS.has(tld.toLowerCase())) {
    return {
      input: value,
      normalized,
      validity: 'invalid',
      reason: 'file_like_tld',
    };
  }

  if (!STRICT_EMAIL_RE.test(normalized)) {
    return {
      input: value,
      normalized,
      validity: 'looks-valid',
      reason: 'strict_shape',
    };
  }

  if (tld.length > 10) {
    return {
      input: value,
      normalized,
      validity: 'looks-valid',
      reason: 'long_tld',
    };
  }

  return { input: value, normalized, validity: 'valid', reason: 'ok' };
}

export function isValidOrLikelyEmail(value: string): boolean {
  return assessEmailAddress(value).validity !== 'invalid';
}
