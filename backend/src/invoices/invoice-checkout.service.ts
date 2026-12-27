import { Inject, Injectable, Logger } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import {
  CheckoutRefusal,
  CheckoutSession,
  INVOICE_PAYMENT_LINK_PROVIDER,
  InvoicePaymentLinkProvider,
  StripeUnavailableError,
} from './invoice-delivery.providers';
import {
  CheckoutClaim,
  EarlierSession,
  InvoicePaymentPageRepository,
  OutdatedSession,
} from './invoice-payment-page.repository';

export type CheckoutOutcome =
  | { kind: 'checkout'; url: string }
  /** The invoice is not what the customer was looking at. */
  | { kind: 'changed' }
  /** Somebody has just paid and the payment has not reached the invoice yet. */
  | { kind: 'confirming' }
  /** Stripe won't take this payment, now or in a minute. The owner has been told why. */
  | { kind: 'refused' }
  | { kind: 'unreachable' };

/** Paid: the money is on its way to the invoice. Open: Stripe couldn't be reached. */
export type CardPageState = 'closed' | 'paid' | 'open';

const WAIT_MS = 400;
const WAITS = 15;
/** Card pages closed at the same time when a whole business is meant. */
const AT_ONCE = 10;
/** Nobody should lose the card page while typing, so one that ends sooner isn't handed out again. */
const TIME_TO_PAY_MS = 15 * 60_000;

/**
 * One invoice has at most one Stripe session that can be paid. A new one is only made
 * once Stripe has confirmed that the one before it is over, so two presses, two tabs or
 * a changed amount can't lead to two charges.
 */
@Injectable()
export class InvoiceCheckoutService {
  private readonly logger = new Logger(InvoiceCheckoutService.name);

  constructor(
    private readonly pages: InvoicePaymentPageRepository,
    @Inject(INVOICE_PAYMENT_LINK_PROVIDER) private readonly stripe: InvoicePaymentLinkProvider,
  ) {}

  async start(
    organizationId: number,
    invoiceId: number,
    seen: { amount: string; currency: string },
    returnUrl: string,
  ): Promise<CheckoutOutcome> {
    for (let wait = 0; wait <= WAITS; wait += 1) {
      const outcome = await this.pages.claim(organizationId, invoiceId, seen);
      if (outcome.kind === 'changed') return outcome;
      if (outcome.kind === 'claimed') return this.run(outcome.claim, outcome.earlier, returnUrl);
      // The press before this one is nearly done, and its page will do for both.
      await new Promise((resolve) => { setTimeout(resolve, WAIT_MS); });
    }
    return { kind: 'unreachable' };
  }

  private async run(
    claim: CheckoutClaim,
    earlier: EarlierSession[],
    returnUrl: string,
  ): Promise<CheckoutOutcome> {
    try {
      for (const session of earlier) {
        const found = await this.lookUp(session);
        if (found?.status === 'open' && session.from_page && found.url && this.fits(found, session, claim)) {
          await this.pages.reuse(claim, session.session_id, found.url);
          return { kind: 'checkout', url: found.url };
        }
        const paid = found?.status === 'complete' ? found
          : found?.status === 'open' ? await this.close(session) : null;
        if (paid && !await this.pages.recorded(paid.paymentReference)) {
          await this.pages.giveUp(claim, 'An earlier session was paid and is being confirmed');
          return { kind: 'confirming' };
        }
        if (!paid) await this.pages.retire(session.session_id, 'Closed for a newer payment page');
      }
      const created = await this.stripe.create({
        invoiceId: claim.invoice_id,
        invoiceNumber: claim.invoice_number,
        organizationId: claim.organization_id,
        amountDue: claim.amount_due,
        currency: claim.currency,
        customerName: claim.customer_name,
        customerEmail: claim.customer_email,
        idempotencyKey: `invoice-payment-page:${claim.organization_id}:${claim.id}`,
        stripeAccountId: claim.stripe_account_id,
        returnUrl,
      });
      if (created.kind === 'refused') {
        await this.pages.refuse(claim, created.refusal);
        this.reportRefusal(created.refusal);
        return { kind: 'refused' };
      }
      if (await this.pages.complete(claim, created.sessionId, created.url)) {
        return { kind: 'checkout', url: created.url };
      }
      // Nobody has its address, so a failure to close it does no harm.
      await this.stripe.close(created.sessionId, claim.stripe_account_id).catch(() => undefined);
      return { kind: 'changed' };
    } catch (error) {
      await this.pages.giveUp(claim, message(error));
      this.reportOutage(error);
      return { kind: 'unreachable' };
    }
  }

  /** Stripe's code and nothing else: no name, no address, no invoice. */
  private reportRefusal({ reason, code, status, param, requestId }: CheckoutRefusal): void {
    this.logger.warn('Stripe refused to open a card page', { reason, code, status, param, requestId });
    if (reason === 'other') Sentry.captureMessage(`Stripe refused to open a card page: ${code}`, 'warning');
  }

  private reportOutage(error: unknown): void {
    const status = error instanceof StripeUnavailableError ? error.status : null;
    const kind = error instanceof Error ? error.name : 'unknown';
    if (error instanceof StripeUnavailableError && error.keyRefused) {
      this.logger.error('Stripe does not accept our key, so no invoice can be paid by card', { status });
      Sentry.captureMessage('Stripe does not accept our key, so no invoice can be paid by card', 'error');
    } else this.logger.warn('No card page could be opened just now', { kind, status });
  }

  private async lookUp(session: EarlierSession): Promise<CheckoutSession | null> {
    return session.stripe_account_id
      ? this.stripe.find(session.session_id, session.stripe_account_id)
      : null;
  }

  /** The session itself when it turns out to have been paid at the last moment. */
  private async close(session: EarlierSession): Promise<CheckoutSession | null> {
    const account = String(session.stripe_account_id);
    return await this.stripe.close(session.session_id, account) === 'paid'
      ? this.stripe.find(session.session_id, account)
      : null;
  }

  private fits(found: CheckoutSession, session: EarlierSession, claim: CheckoutClaim): boolean {
    return found.expiresAt - Date.now() >= TIME_TO_PAY_MS
      && found.amountCents === Math.round(Number(claim.amount_due) * 100)
      && found.currency === claim.currency
      && session.stripe_account_id === claim.stripe_account_id;
  }

  /** Right after an invoice changed. What doesn't succeed here is tried again every minute. */
  closeOutdated(invoiceId: number): void {
    void this.closeDue(10, invoiceId).catch(() => {
      this.logger.warn('Outdated payment pages could not be read; the next cycle tries again');
    });
  }

  async closeDue(limit = 25, invoiceId: number | null = null): Promise<{ closed: number }> {
    let closed = 0;
    for (const session of await this.pages.claimOutdated(limit, invoiceId)) {
      if (await this.closeOne(session) === 'closed') closed += 1;
    }
    return { closed };
  }

  /**
   * Closes every card page of an invoice before it is deleted or cancelled, and says whether
   * somebody has just paid on one. A deleted invoice takes its sessions with it, so that is the
   * only moment they are known. Money on one still open would belong to no invoice.
   */
  async closeAll(organizationId: number, invoiceId: number): Promise<CardPageState> {
    return this.closeEach(await this.pages.openSessions(organizationId, invoiceId));
  }

  /**
   * The same for every invoice of a business, before it disconnects Stripe. Open means that at
   * least one can still be paid.
   */
  async closeForOrganization(organizationId: number): Promise<'closed' | 'open'> {
    const sessions = await this.pages.openSessions(organizationId, null);
    let unreachable = false;
    for (let from = 0; from < sessions.length && !unreachable; from += AT_ONCE) {
      unreachable = await this.closeEach(sessions.slice(from, from + AT_ONCE)) === 'open';
    }
    return unreachable ? 'open' : 'closed';
  }

  private async closeEach(sessions: OutdatedSession[]): Promise<CardPageState> {
    const states = await Promise.all(sessions.map((session) => this.closeOne(session)));
    return states.find((state) => state === 'paid') ?? states.find((state) => state === 'open') ?? 'closed';
  }

  private async closeOne(session: OutdatedSession): Promise<CardPageState> {
    try {
      const outcome = session.stripe_account_id
        ? await this.stripe.close(session.session_id, session.stripe_account_id)
        : 'closed';
      if (outcome === 'paid') {
        await this.pages.closeLater(session.id, null, 'Paid before it could be closed');
        return 'paid';
      }
      await this.pages.retire(session.session_id, 'Closed because the invoice changed');
      return 'closed';
    } catch (error) {
      const seconds = Math.min(900, 30 * 2 ** Math.min(session.close_attempts, 5));
      await this.pages.closeLater(session.id, seconds, message(error));
      return 'open';
    }
  }
}

const message = (error: unknown): string => (error instanceof Error ? error.message : 'Unknown Stripe failure');
