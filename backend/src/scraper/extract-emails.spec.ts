import {
  extractEmailsFromMailtoHrefs,
  extractEmailsFromText,
  isLikelyScrapedEmail,
} from './extract-emails';

describe('extract-emails', () => {
  it('extracts normalized emails from plain text and removes duplicates', () => {
    const text = 'Contact Sales@Acme.com or sales@acme.com today.';
    expect(extractEmailsFromText(text)).toEqual(['sales@acme.com']);
  });

  it('ignores email-like strings that include path fragments', () => {
    const text = 'Broken sample: support@example.com/docs should be ignored.';
    expect(extractEmailsFromText(text)).toEqual([]);
  });

  it('extracts mailto emails and strips query params', () => {
    const html = '<a href="mailto:hello@company.com?subject=hi">Email us</a>';
    expect(extractEmailsFromMailtoHrefs(html)).toEqual(['hello@company.com']);
  });

  it('accepts likely addresses but rejects invalid candidates', () => {
    expect(isLikelyScrapedEmail('team@vendor.com')).toBe(true);
    expect(isLikelyScrapedEmail('team@vendor.com/offer')).toBe(false);
  });
});
