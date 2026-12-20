import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

const TOKEN = /^([1-9]\d{0,9})\.([A-Za-z0-9_-]{43})$/;

export type CampaignUnsubscribeClaims = {
  recipientId: number;
  organizationId: number;
  campaignId: number;
  email: string;
};

const MINIMUM = 32;

/** The key every link was signed with before this capability had a secret of its own. */
export const derivedCampaignUnsubscribeKey = (accountSecret: string): Buffer =>
  createHash('sha256')
    .update(`itemize-campaign-unsubscribe-key-v1:${accountSecret}`)
    .digest();

const dedicated = (): Buffer | null => {
  const value = process.env.CAMPAIGN_UNSUBSCRIBE_SECRET?.trim();
  if (!value) return null;
  if (value.length < MINIMUM) {
    throw new Error(`CAMPAIGN_UNSUBSCRIBE_SECRET must be at least ${MINIMUM} characters`);
  }
  return Buffer.from(value);
};

const derived = (): Buffer | null => {
  const value = process.env.JWT_SECRET?.trim();
  return value ? derivedCampaignUnsubscribeKey(value) : null;
};

/**
 * Keys that no longer sign anything but still honour a link already sitting in
 * an inbox. An entry is either an earlier dedicated secret, or `sha256:` and the
 * 64 hex digits of a derived key carried across an account-secret rotation.
 */
export function retiredCampaignUnsubscribeKeys(
  value = process.env.CAMPAIGN_UNSUBSCRIBE_PREVIOUS_SECRETS,
): Buffer[] {
  return (value ?? '').split(',').map((entry) => entry.trim()).filter(Boolean).map((entry) => {
    const carried = /^sha256:([a-f\d]{64})$/i.exec(entry);
    if (carried) return Buffer.from(carried[1], 'hex');
    if (entry.length < MINIMUM || entry.toLowerCase().startsWith('sha256:')) {
      throw new Error(
        `CAMPAIGN_UNSUBSCRIBE_PREVIOUS_SECRETS entries must be at least ${MINIMUM} characters, or sha256: and 64 hex digits`,
      );
    }
    return Buffer.from(entry);
  });
}

const signingKey = (): Buffer => {
  const key = dedicated() ?? derived();
  if (!key) {
    throw new Error('Campaign unsubscribe tokens require CAMPAIGN_UNSUBSCRIBE_SECRET or JWT_SECRET');
  }
  return key;
};

const verificationKeys = (): Buffer[] => {
  const keys = [dedicated(), derived(), ...retiredCampaignUnsubscribeKeys()]
    .filter((key): key is Buffer => key !== null);
  if (keys.length === 0) {
    throw new Error('Campaign unsubscribe tokens require CAMPAIGN_UNSUBSCRIBE_SECRET or JWT_SECRET');
  }
  return keys;
};

const signature = (claims: CampaignUnsubscribeClaims, key: Buffer): string =>
  createHmac('sha256', key)
    .update([
      'itemize-campaign-unsubscribe-v1',
      claims.recipientId,
      claims.organizationId,
      claims.campaignId,
      claims.email.trim().toLowerCase(),
    ].join(':'))
    .digest('base64url');

export const campaignUnsubscribeToken = (
  claims: CampaignUnsubscribeClaims,
): string => `${claims.recipientId}.${signature(claims, signingKey())}`;

export const campaignUnsubscribeRecipientId = (token: string): number | null => {
  const matched = TOKEN.exec(token);
  if (!matched) return null;
  const id = Number(matched[1]);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};

export const campaignUnsubscribeTokenMatches = (
  token: string,
  claims: CampaignUnsubscribeClaims,
): boolean => {
  const matched = TOKEN.exec(token);
  if (!matched || Number(matched[1]) !== claims.recipientId) return false;
  const actual = Buffer.from(matched[2]);
  let accepted = false;
  // Every key is tried, so the time taken does not say which one signed the link.
  for (const key of verificationKeys()) {
    const expected = Buffer.from(signature(claims, key));
    if (expected.length === actual.length && timingSafeEqual(expected, actual)) accepted = true;
  }
  return accepted;
};

export const campaignUnsubscribeUrl = (token: string): string => {
  const fallback = process.env.NODE_ENV === 'production'
    ? 'https://api.itemize.cloud'
    : `http://localhost:${process.env.PORT || '3100'}`;
  const configured = process.env.PUBLIC_API_URL
    || process.env.BACKEND_URL
    || process.env.API_URL
    || fallback;
  const url = new URL(configured);
  if (process.env.NODE_ENV === 'production' && url.protocol !== 'https:') {
    throw new Error('Campaign unsubscribe URLs must use HTTPS in production');
  }
  return new URL(`/api/campaigns/unsubscribe/${token}`, url.origin).toString();
};
