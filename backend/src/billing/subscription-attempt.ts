import { createHash } from 'node:crypto';
import type Stripe from 'stripe';

type Session = Stripe.Checkout.Session;
export interface SubscriptionAttempt {
  key: string;
  pending: Session | null;
  ambiguous: boolean;
  previous: boolean;
}

// Read the customer's checkout history BEFORE checking for a subscription. Two
// tabs seeing the same last closed session must send Stripe the same key, even
// on different servers. A completed or expired session starts a new attempt.
export async function subscriptionAttempt(stripe: Stripe, customer: string): Promise<SubscriptionAttempt> {
  let closed: string | undefined;
  let pending: Session | null = null;
  let ambiguous = false;
  const cutoff = Date.now() / 1000 - 86400;
  for await (const session of stripe.checkout.sessions.list({ customer, limit: 100 })) {
    // Checkout sessions can stay open for at most 24 hours.
    if (closed && session.created < cutoff) break;
    if (session.mode !== 'subscription') continue;
    if (session.customer !== customer) throw new Error('Checkout customer mismatch');
    if (session.status === 'open') {
      if (pending) ambiguous = true;
      pending = session;
    } else if (session.status === 'complete' || session.status === 'expired') {
      closed ??= session.id;
    } else {
      throw new Error('Unknown checkout state');
    }
  }
  const digest = createHash('sha256').update(JSON.stringify([customer, closed])).digest('hex');
  return { key: 'itemize-subscription-' + digest, pending, ambiguous, previous: !!closed };
}

export class PendingCheckoutConflict extends Error {
  constructor() {
    super('Another checkout is pending. Finish it or wait for it to expire before starting a different checkout.');
  }
}

export function pendingSubscriptionUrl(
  attempt: SubscriptionAttempt,
  params: Stripe.Checkout.SessionCreateParams,
): string | undefined {
  const session = attempt.pending;
  if (!session) return undefined;
  if (attempt.ambiguous || !session.url || session.customer !== params.customer
    || session.success_url !== params.success_url || session.cancel_url !== params.cancel_url
    || !params.metadata?.checkoutPriceId
    || Object.entries(params.metadata).some(([key, value]) => session.metadata?.[key] !== value)) {
    throw new PendingCheckoutConflict();
  }
  return session.url;
}
