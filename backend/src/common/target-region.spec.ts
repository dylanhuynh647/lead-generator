import { matchesTargetRegion } from './target-region';

describe('matchesTargetRegion', () => {
  const profile = {
    targetRegions: ['Ontario, Canada'],
  };

  it('accepts leads with direct Ontario location evidence', () => {
    expect(matchesTargetRegion('Toronto, Ontario, Canada', profile)).toBe(true);
    expect(matchesTargetRegion('Mississauga, ON, Canada', profile)).toBe(true);
  });

  it('rejects unknown locations when a target region exists', () => {
    expect(matchesTargetRegion(undefined, profile)).toBe(false);
    expect(matchesTargetRegion('', profile)).toBe(false);
  });

  it('accepts .ca domains as Canadian evidence when location is unknown', () => {
    expect(
      matchesTargetRegion(undefined, profile, { domain: 'example.ca' }),
    ).toBe(true);
    expect(
      matchesTargetRegion('', profile, {
        sourceUrl: 'https://supplier.ca/contact',
      }),
    ).toBe(true);
  });

  it('rejects explicit non-target locations even if they mention Canada elsewhere', () => {
    expect(matchesTargetRegion('Brussels, Belgium', profile)).toBe(false);
    expect(matchesTargetRegion('New York, United States', profile)).toBe(false);
    expect(
      matchesTargetRegion('New York, United States', profile, {
        domain: 'example.ca',
      }),
    ).toBe(false);
  });

  it('handles city-level regions without accepting distant countries', () => {
    const cityProfile = { targetRegions: ['Toronto, Ontario, Canada'] };

    expect(matchesTargetRegion('Toronto, ON, Canada', cityProfile)).toBe(true);
    expect(matchesTargetRegion('Paris, France', cityProfile)).toBe(false);
  });
});
