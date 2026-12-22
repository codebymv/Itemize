import { Injectable } from '@nestjs/common';
import Stripe from 'stripe';
import { closeOpenSessions, resumableUrl, subscriptionAttempt, SubscriptionAttempt } from './subscription-attempt';
import { cancelsAtPeriodEnd } from './subscription-ending';

export type BillingSubscription = {
  id: string;
  status: string;
  priceId: string | null;
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
  trialEnd: Date | null;
  cancelAtPeriodEnd: boolean;
};

@Injectable()
export class StripeBillingProvider {
  private readonly stripe: Stripe;

  constructor() {
    this.stripe = new Stripe(
      process.env.STRIPE_SECRET_KEY?.trim() || 'sk_test_unconfigured',
      { maxNetworkRetries: 1, timeout: 10_000 },
    );
  }

  isConfigured(): boolean {
    return Boolean(process.env.STRIPE_SECRET_KEY?.trim());
  }

  async createCustomer(input: {
    email: string;
    name: string;
    organizationId: number;
    generation?: string;
  }): Promise<string> {
    this.requireConfiguration();
    const customer = await this.stripe.customers.create(
      {
        email: input.email,
        name: input.name,
        metadata: { organizationId: String(input.organizationId) },
      },
      {
        idempotencyKey: input.generation
          ? `billing-customer:${input.organizationId}:${input.generation}`
          : `billing-customer:${input.organizationId}`,
      },
    );
    return customer.id;
  }

  async activeSubscription(
    customerId: string,
    includeRecoverable = false,
  ): Promise<BillingSubscription | null> {
    this.requireConfiguration();
    const subscriptions = this.stripe.subscriptions.list({
      customer: customerId,
      status: 'all',
      limit: 100,
    });
    const statuses = new Set(includeRecoverable
      ? ['active', 'trialing', 'past_due', 'unpaid', 'paused', 'incomplete']
      : ['active', 'trialing']);
    let subscription: Stripe.Subscription | undefined;
    for await (const candidate of subscriptions) {
      if (statuses.has(candidate.status)) { subscription = candidate; break; }
    }
    if (!subscription) return null;
    const raw = subscription as unknown as Record<string, unknown>;
    const items = subscription.items.data;
    const firstItem = items[0] as unknown as Record<string, unknown> | undefined;
    return {
      id: subscription.id,
      status: subscription.status,
      priceId: items[0]?.price?.id ?? null,
      currentPeriodStart: this.timestamp(
        raw.current_period_start ?? firstItem?.current_period_start,
      ),
      currentPeriodEnd: this.timestamp(
        raw.current_period_end ?? firstItem?.current_period_end,
      ),
      trialEnd: this.timestamp(raw.trial_end),
      cancelAtPeriodEnd: cancelsAtPeriodEnd(
        subscription.cancel_at_period_end,
        subscription.cancel_at,
        raw.current_period_end ?? firstItem?.current_period_end,
      ),
    };
  }

  subscriptionAttempt(customerId: string): Promise<SubscriptionAttempt> {
    this.requireConfiguration();
    return subscriptionAttempt(this.stripe, customerId);
  }

  async createCheckoutSession(input: {
    customerId: string;
    priceId: string;
    organizationId: number;
    successUrl: string;
    cancelUrl: string;
    attempt: SubscriptionAttempt;
  }): Promise<string> {
    this.requireConfiguration();
    const params: Stripe.Checkout.SessionCreateParams = {
      customer: input.customerId,
      mode: 'subscription',
      payment_method_types: ['card'],
      line_items: [{ price: input.priceId, quantity: 1 }],
      success_url: input.successUrl,
      cancel_url: input.cancelUrl,
      metadata: {
        organizationId: String(input.organizationId),
        type: 'subscription_upgrade',
        checkoutPriceId: input.priceId,
      },
    };
    const resumable = resumableUrl(input.attempt, params);
    if (resumable) return resumable;
    let attempt = input.attempt;
    if (attempt.open.length) {
      await closeOpenSessions(this.stripe, attempt);
      attempt = await subscriptionAttempt(this.stripe, input.customerId);
    }
    const session = await this.stripe.checkout.sessions.create(params, {
      idempotencyKey: attempt.key,
    });
    if (!session.url) throw new Error('Stripe did not return a checkout URL');
    return session.url;
  }

  async createPortalSession(
    customerId: string,
    returnUrl: string,
    idempotencyKey: string,
  ): Promise<string> {
    this.requireConfiguration();
    const session = await this.stripe.billingPortal.sessions.create(
      {
        customer: customerId,
        return_url: returnUrl,
        ...(process.env.STRIPE_BILLING_PORTAL_CONFIGURATION_ID?.trim()
          ? { configuration: process.env.STRIPE_BILLING_PORTAL_CONFIGURATION_ID.trim() }
          : {}),
      },
      { idempotencyKey },
    );
    return session.url;
  }

  async changeSubscriptionPrice(
    subscriptionId: string,
    priceId: string,
  ): Promise<void> {
    this.requireConfiguration();
    const subscription = await this.stripe.subscriptions.retrieve(subscriptionId);
    const itemId = subscription.items.data[0]?.id;
    if (!itemId) throw new Error('Subscription has no items');
    await this.stripe.subscriptions.update(subscriptionId, {
      items: [{ id: itemId, price: priceId }],
      proration_behavior: 'create_prorations',
    });
  }

  private requireConfiguration(): void {
    if (!this.isConfigured()) throw new Error('Stripe is not configured');
  }

  private timestamp(value: unknown): Date | null {
    return typeof value === 'number' && Number.isFinite(value)
      ? new Date(value * 1000)
      : null;
  }
}
