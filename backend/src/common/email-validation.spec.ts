import { assessEmailAddress, isValidOrLikelyEmail } from './email-validation';

describe('email-validation', () => {
  it('normalizes and marks strict business addresses as valid', () => {
    const result = assessEmailAddress('  Sales@Example-Biz.com  ');
    expect(result.normalized).toBe('sales@example-biz.com');
    expect(result.validity).toBe('valid');
  });

  it('flags malformed candidates as invalid', () => {
    const result = assessEmailAddress('john@example.com/support');
    expect(result.validity).toBe('invalid');
    expect(result.reason).toBe('path_or_slash');
  });

  it('keeps long-tld addresses as looks-valid for review', () => {
    const result = assessEmailAddress('ops@example.international');
    expect(result.validity).toBe('looks-valid');
    expect(isValidOrLikelyEmail('ops@example.international')).toBe(true);
  });

  it('rejects reserved or fake domains', () => {
    const result = assessEmailAddress('team@example.com');
    expect(result.validity).toBe('invalid');
    expect(result.reason).toBe('reserved_domain');
  });
});
