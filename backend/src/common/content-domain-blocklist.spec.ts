import { isBlockedContentDomain } from './content-domain-blocklist';

describe('isBlockedContentDomain', () => {
  it('blocks social and post hosts from becoming lead sources', () => {
    expect(isBlockedContentDomain('https://www.facebook.com/some-post')).toBe(
      true,
    );
    expect(isBlockedContentDomain('instagram.com/example')).toBe(true);
    expect(isBlockedContentDomain('https://www.tiktok.com/@brand/video/1')).toBe(
      true,
    );
  });

  it('blocks news, software, and app marketplace hosts from becoming lead sources', () => {
    expect(isBlockedContentDomain('https://kotaku.com/game-news')).toBe(true);
    expect(isBlockedContentDomain('techspot.com/reviews')).toBe(true);
    expect(isBlockedContentDomain('https://apps.apple.com/ca/app/example')).toBe(
      true,
    );
  });
});
