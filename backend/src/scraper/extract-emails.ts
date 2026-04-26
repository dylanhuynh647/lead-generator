import { assessEmailAddress } from '../common/email-validation';

const EMAIL_RE =
  /(^|[^a-z0-9._%+-])([a-z0-9][a-z0-9._%+-]{0,63}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+)(?=$|[^a-z0-9._%+-])/gi;

export function isLikelyScrapedEmail(value: string): boolean {
  return assessEmailAddress(value).validity !== 'invalid';
}

export function extractEmailsFromText(text: string): string[] {
  if (!text) return [];

  const out: string[] = [];
  const seen = new Set<string>();
  EMAIL_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = EMAIL_RE.exec(text)) !== null) {
    const candidate = match[2];
    const assessment = assessEmailAddress(candidate);
    if (assessment.validity !== 'valid' || !assessment.normalized) continue;
    if (seen.has(assessment.normalized)) continue;
    seen.add(assessment.normalized);
    out.push(assessment.normalized);
  }
  return out;
}

export function extractEmailsFromMailtoHrefs(html: string): string[] {
  const out: string[] = [];
  const re = /mailto:([^"'\s<>]+)/gi;
  const seen = new Set<string>();
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const assessment = assessEmailAddress(m[1]);
    if (assessment.validity === 'invalid' || !assessment.normalized) continue;
    if (seen.has(assessment.normalized)) continue;
    seen.add(assessment.normalized);
    out.push(assessment.normalized);
  }
  return out;
}
