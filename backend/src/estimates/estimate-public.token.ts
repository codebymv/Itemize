import { createHash, createHmac } from 'node:crypto';
import { publicLinkSecret } from '../common/public-link-secret';

const TOKEN = /^[A-Za-z0-9_-]{32,128}$/;

export const estimateDeliveryToken = (
  organizationId: number,
  estimateId: number,
  idempotencyKey: string,
): string => createHmac('sha256', publicLinkSecret())
  .update(`itemize-estimate-capability-v1:${organizationId}:${estimateId}:${idempotencyKey}`)
  .digest('base64url');

export const estimateDeliveryTokenHash = (
  organizationId: number,
  estimateId: number,
  idempotencyKey: string,
): string => createHash('sha256')
  .update(estimateDeliveryToken(organizationId, estimateId, idempotencyKey))
  .digest('hex');

export const estimatePublicTokenHash = (token: string): string | null => {
  if (!TOKEN.test(token)) return null;
  return createHash('sha256').update(token).digest('hex');
};
