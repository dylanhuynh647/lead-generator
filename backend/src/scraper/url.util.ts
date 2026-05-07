export function normalizeHref(
  baseUrl: string,
  href: string | undefined,
): string | null {
  if (!href || href.startsWith('#') || href.startsWith('javascript:'))
    return null;
  try {
    const u = new URL(href.trim(), baseUrl);
    u.hash = '';
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.href;
  } catch {
    return null;
  }
}

export function sameRegistrableDomain(a: string, b: string): boolean {
  try {
    return (
      new URL(a).hostname.replace(/^www\./, '') ===
      new URL(b).hostname.replace(/^www\./, '')
    );
  } catch {
    return false;
  }
}

export function registrableHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return '';
  }
}

export function pathPriority(pathname: string): number {
  const p = pathname.toLowerCase();
  if (/(^|\/)contact(\/|$)/i.test(p)) return 0;
  if (/(^|\/)about(\/|$)/i.test(p)) return 1;
  if (/(^|\/)team(\/|$)/i.test(p)) return 2;
  if (/(^|\/)careers(\/|$)/i.test(p)) return 3;
  return 10;
}
