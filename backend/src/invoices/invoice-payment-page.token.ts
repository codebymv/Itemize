import { createHash, createHmac } from 'node:crypto';
import { publicLinkSecret } from '../common/public-link-secret';

const TOKEN = /^[A-Za-z0-9_-]{32,128}$/;

/** The same request always makes the same link, so an email that is tried again carries the first one. */
export const invoicePaymentPageToken = (
  organizationId: number,
  invoiceId: number,
  requestKey: string,
): string => createHmac('sha256', publicLinkSecret())
  .update(`itemize-invoice-payment-page-v1:${organizationId}:${invoiceId}:${requestKey}`)
  .digest('base64url');

export const invoicePaymentPageTokenHash = (token: string): string | null => {
  if (!TOKEN.test(token)) return null;
  return createHash('sha256').update(token).digest('hex');
};

export const frontendOrigin = (): string => {
  const fallback = process.env.NODE_ENV === 'production'
    ? 'https://itemize.cloud'
    : 'http://localhost:5173';
  try {
    const configured = new URL(process.env.FRONTEND_URL || fallback);
    return ['http:', 'https:'].includes(configured.protocol) ? configured.origin : fallback;
  } catch {
    return fallback;
  }
};

export const invoicePaymentPageUrl = (token: string): string => `${frontendOrigin()}/pay/${token}`;
