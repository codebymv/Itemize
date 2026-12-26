import { createHash } from 'node:crypto';

/** What private links to a customer are derived from. Each kind of link mixes in its own name. */
export const publicLinkSecret = (): Buffer => {
  const dedicated = process.env.ESTIMATE_TOKEN_DERIVATION_KEY?.trim();
  if (dedicated) {
    if (dedicated.length < 32) {
      throw new Error('ESTIMATE_TOKEN_DERIVATION_KEY must be at least 32 characters');
    }
    return Buffer.from(dedicated);
  }
  const legacy = process.env.JWT_SECRET?.trim();
  if (!legacy) {
    throw new Error('Estimate token derivation requires ESTIMATE_TOKEN_DERIVATION_KEY or JWT_SECRET');
  }
  return createHash('sha256')
    .update(`itemize-estimate-key-v1:${legacy}`)
    .digest();
};
