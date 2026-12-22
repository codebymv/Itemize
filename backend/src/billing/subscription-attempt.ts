import { createHash } from 'node:crypto';
import type Stripe from 'stripe';

type Session = Stripe.Checkout.Session;
export interface SubscriptionAttempt {
  key: string;
  /** Checkout pages that can still be paid, newest first. */
  open: Session[];
  previous: boolean;
}

/** Checkout cannot continue right now. The message is written for the customer. */
export class CheckoutConflict extends Error {
  constructor(message: string, readonly reason: string) {
    super(message);
  }
}

// Read the customer's checkout history BEFORE checking for a subscription. Two
// tabs seeing the same last closed session must send Stripe the same key, even
// on different servers. A completed or expired session starts a new attempt.
export async function subscriptionAttempt(stripe: Stripe, customer: string): Promise<SubscriptionAttempt> {
  let closed: string | undefined;
  const open: Session[] = [];
  const cutoff = Date.now() / 1000 - 86400;
  for await (const session of stripe.checkout.sessions.list({ customer, limit: 100 })) {
    // Checkout sessions can stay open for at most 24 hours.
    if (closed && session.created < cutoff) break;
    if (session.mode !== 'subscription') continue;
    if (session.customer !== customer) throw new Error('Checkout customer mismatch');
    if (session.status === 'open') {
      open.push(session);
    } else if (session.status === 'complete' || session.status === 'expired') {
      closed ??= session.id;
    } else {
      throw new Error('Unknown checkout state');
    }
  }
  const digest = createHash('sha256').update(JSON.stringify([customer, closed])).digest('hex');
  return { key: 'itemize-subscription-' + digest, open, previous: !!closed };
}

/** The open page, when it is the only one and sells exactly what was asked for. */
export function resumableUrl(
  attempt: SubscriptionAttempt,
  params: Stripe.Checkout.SessionCreateParams,
): string | undefined {
  const [session, another] = attempt.open;
  if (!session || another || !session.url || session.customer !== params.customer
    || session.success_url !== params.success_url || session.cancel_url !== params.cancel_url
    || !params.metadata?.checkoutPriceId
    || Object.entries(params.metadata).some(([key, value]) => session.metadata?.[key] !== value)) {
    return undefined;
  }
  return session.url;
}

/**
 * Closes the pages an earlier attempt left open, so a customer who changes
 * their mind about the plan can buy at once. An expired page can no longer be
 * paid, which keeps it to one subscription. A page that was just paid cannot
 * be expired, and then nothing new is sold.
 */
export async function closeOpenSessions(stripe: Stripe, attempt: SubscriptionAttempt): Promise<void> {
  for (const session of attempt.open) {
    try {
      await stripe.checkout.sessions.expire(session.id);
    } catch (error) {
      const current = await stripe.checkout.sessions.retrieve(session.id);
      if (current.status === 'expired') continue;
      if (current.status !== 'complete') throw error;
      throw new CheckoutConflict(
        'Your payment is being confirmed. Refresh this page in a minute.',
        'CHECKOUT_COMPLETED',
      );
    }
  }
}
