import {
  campaignUnsubscribeRecipientId,
  campaignUnsubscribeToken,
  campaignUnsubscribeTokenMatches,
  campaignUnsubscribeUrl,
  derivedCampaignUnsubscribeKey,
  retiredCampaignUnsubscribeKeys,
} from './campaign-unsubscribe.token';

describe('campaign unsubscribe capability', () => {
  const claims = {
    recipientId: 12,
    organizationId: 4,
    campaignId: 9,
    email: 'Recipient@Example.com',
  };
  const account = 'campaign-unsubscribe-test-secret-at-least-32-characters';
  const first = 'first-dedicated-unsubscribe-secret-0123456789';
  const second = 'second-dedicated-unsubscribe-secret-0123456789';
  const names = ['JWT_SECRET', 'CAMPAIGN_UNSUBSCRIBE_SECRET', 'CAMPAIGN_UNSUBSCRIBE_PREVIOUS_SECRETS', 'PUBLIC_API_URL'] as const;
  const saved = Object.fromEntries(names.map((name) => [name, process.env[name]]));

  beforeEach(() => {
    process.env.JWT_SECRET = account;
    process.env.PUBLIC_API_URL = 'https://api.itemize.test/base/path';
    delete process.env.CAMPAIGN_UNSUBSCRIBE_SECRET;
    delete process.env.CAMPAIGN_UNSUBSCRIBE_PREVIOUS_SECRETS;
  });

  afterAll(() => {
    for (const name of names) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  });

  it('creates a stable recipient-bound token and public URL', () => {
    const token = campaignUnsubscribeToken(claims);
    expect(token).toMatch(/^12\.[A-Za-z0-9_-]{43}$/);
    expect(campaignUnsubscribeRecipientId(token)).toBe(12);
    expect(campaignUnsubscribeTokenMatches(token, {
      ...claims,
      email: 'recipient@example.com',
    })).toBe(true);
    expect(campaignUnsubscribeUrl(token)).toBe(
      `https://api.itemize.test/api/campaigns/unsubscribe/${token}`,
    );
  });

  it('rejects malformed and cross-recipient capabilities', () => {
    const token = campaignUnsubscribeToken(claims);
    expect(campaignUnsubscribeRecipientId('not-a-token')).toBeNull();
    expect(campaignUnsubscribeTokenMatches(token, { ...claims, campaignId: 10 })).toBe(false);
    expect(campaignUnsubscribeTokenMatches(`13.${token.split('.')[1]}`, claims)).toBe(false);
  });

  it('requires HTTPS for production unsubscribe URLs', () => {
    process.env.NODE_ENV = 'production';
    process.env.PUBLIC_API_URL = 'http://api.itemize.test';
    expect(() => campaignUnsubscribeUrl(campaignUnsubscribeToken(claims)))
      .toThrow('Campaign unsubscribe URLs must use HTTPS in production');
    process.env.NODE_ENV = 'test';
  });

  it('signs new links with its own secret and still honours every link already sent', () => {
    const issuedBefore = campaignUnsubscribeToken(claims);

    process.env.CAMPAIGN_UNSUBSCRIBE_SECRET = first;
    const issuedAfter = campaignUnsubscribeToken(claims);
    expect(issuedAfter).not.toBe(issuedBefore);
    expect(campaignUnsubscribeTokenMatches(issuedAfter, claims)).toBe(true);
    expect(campaignUnsubscribeTokenMatches(issuedBefore, claims)).toBe(true);

    // The dedicated secret changes: the retired one is carried for verification only.
    process.env.CAMPAIGN_UNSUBSCRIBE_SECRET = second;
    expect(campaignUnsubscribeTokenMatches(issuedAfter, claims)).toBe(false);
    process.env.CAMPAIGN_UNSUBSCRIBE_PREVIOUS_SECRETS = ` ${first} `;
    expect(campaignUnsubscribeTokenMatches(issuedAfter, claims)).toBe(true);
    expect(campaignUnsubscribeToken(claims)).not.toBe(issuedAfter);

    // The account secret changes: the earliest links survive only if their key is carried.
    process.env.JWT_SECRET = 'a-rotated-account-secret-that-is-long-enough-000';
    expect(campaignUnsubscribeTokenMatches(issuedBefore, claims)).toBe(false);
    process.env.CAMPAIGN_UNSUBSCRIBE_PREVIOUS_SECRETS =
      `${first},sha256:${derivedCampaignUnsubscribeKey(account).toString('hex')}`;
    expect(campaignUnsubscribeTokenMatches(issuedBefore, claims)).toBe(true);
    expect(campaignUnsubscribeTokenMatches(issuedAfter, claims)).toBe(true);
  });

  it('does not let a retired or account-derived key change who a link belongs to', () => {
    process.env.CAMPAIGN_UNSUBSCRIBE_SECRET = second;
    process.env.CAMPAIGN_UNSUBSCRIBE_PREVIOUS_SECRETS = first;
    const token = campaignUnsubscribeToken(claims);
    expect(campaignUnsubscribeTokenMatches(token, { ...claims, organizationId: 5 })).toBe(false);
    expect(campaignUnsubscribeTokenMatches(token, { ...claims, email: 'other@example.com' })).toBe(false);
    expect(campaignUnsubscribeTokenMatches(`12.${'A'.repeat(43)}`, claims)).toBe(false);
  });

  it('refuses weak or malformed secrets instead of signing with them', () => {
    process.env.CAMPAIGN_UNSUBSCRIBE_SECRET = 'short';
    expect(() => campaignUnsubscribeToken(claims)).toThrow('at least 32 characters');
    delete process.env.CAMPAIGN_UNSUBSCRIBE_SECRET;
    expect(() => retiredCampaignUnsubscribeKeys('short')).toThrow('at least 32 characters');
    expect(() => retiredCampaignUnsubscribeKeys('sha256:not-a-digest-but-long-enough-to-pass-length')).toThrow('64 hex digits');
    expect(retiredCampaignUnsubscribeKeys(undefined)).toEqual([]);
    expect(retiredCampaignUnsubscribeKeys(` , ${first},`)).toHaveLength(1);

    delete process.env.JWT_SECRET;
    expect(() => campaignUnsubscribeToken(claims)).toThrow('require CAMPAIGN_UNSUBSCRIBE_SECRET or JWT_SECRET');
    expect(() => campaignUnsubscribeTokenMatches(`12.${'A'.repeat(43)}`, claims)).toThrow('require CAMPAIGN_UNSUBSCRIBE_SECRET or JWT_SECRET');
  });
});
