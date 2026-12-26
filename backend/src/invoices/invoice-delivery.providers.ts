import { Pool } from 'pg';
import { PG_POOL } from '../database/database.module';
import { clientEmailSender } from '../common/client-email-sender';
import { DurableEmailError, sendDurableEmail } from '../common/durable-email';
import { frontendOrigin } from './invoice-payment-page.token';
import { Inject, Injectable } from '@nestjs/common';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

export type InvoiceEmailMessage = {
  organizationId: number;
  deliveryId: number;
  /** The business the client knows. The address stays the app's own. */
  fromName?: string | null;
  to: string;
  replyTo?: string;
  cc: string[];
  subject: string;
  html: string;
  text: string;
  filename: string;
  pdf: Buffer;
  idempotencyKey: string;
};

export type InvoiceProviderResult =
  | { kind: 'sent'; providerId: string | null }
  | { kind: 'rejected'; message: string };

export const INVOICE_EMAIL_PROVIDER = Symbol('INVOICE_EMAIL_PROVIDER');
export interface InvoiceEmailProvider {
  send(message: InvoiceEmailMessage): Promise<InvoiceProviderResult>;
}

@Injectable()
export class ResendInvoiceEmailProvider implements InvoiceEmailProvider {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}
  async send(message: InvoiceEmailMessage): Promise<InvoiceProviderResult> {
    const apiKey = process.env.RESEND_API_KEY?.trim();
    if (!apiKey) return { kind: 'rejected', message: 'Email service is not configured' };
    try {
      const result = await sendDurableEmail(this.pool,
        {source:'invoice',organizationId:message.organizationId,deliveryId:message.deliveryId},
        message.idempotencyKey, {
          from: clientEmailSender(message.fromName),
          to:[message.to], ...(message.cc.length ? {cc:message.cc} : {}),
          ...(message.replyTo ? {reply_to:message.replyTo} : {}),
          subject:message.subject,html:message.html,text:message.text,
          attachments:[{filename:message.filename,content:message.pdf.toString('base64')}],
        }, apiKey);
      return {kind:'sent',providerId:result.providerId};
    } catch (error) {
      if (error instanceof DurableEmailError && !error.providerOutcomeUnknown) return {kind:'rejected',message:error.message};
      throw error;
    }
  }
}

export type CheckoutRequest = {
  invoiceId: number;
  invoiceNumber: string;
  organizationId: number;
  amountDue: string;
  currency: string;
  customerName: string | null;
  customerEmail: string | null;
  idempotencyKey: string;
  stripeAccountId: string;
  /** Where the customer lands after leaving the card page without paying. */
  returnUrl: string;
};

export type CheckoutRefusalReason =
  | 'amount_too_small' | 'amount_too_large' | 'account_not_ready' | 'account_access' | 'other';

/** A clear no from Stripe. Asking again changes nothing until somebody does something about it. */
export type CheckoutRefusal = {
  reason: CheckoutRefusalReason;
  /** Stripe's own code. Its message is left out, because that can repeat what the customer typed. */
  code: string;
  status: number;
  param: string | null;
  requestId: string | null;
};

export type CheckoutResult =
  | { kind: 'ready'; sessionId: string; url: string }
  | { kind: 'refused'; refusal: CheckoutRefusal };

/** No clear answer. The same request may work in a minute. */
export class StripeUnavailableError extends Error {
  constructor(
    readonly status: number,
    /** Stripe doesn't know our key. Only we can mend that, and it stops every business. */
    readonly keyRefused = false,
  ) {
    super(`Stripe is unavailable (${status})`);
    this.name = 'StripeUnavailableError';
  }
}

export type CheckoutSession = {
  status: 'open' | 'complete' | 'expired';
  url: string | null;
  amountCents: number;
  currency: string;
  /** In milliseconds, like Date.now(). */
  expiresAt: number;
  paymentReference: string | null;
};

export const INVOICE_PAYMENT_LINK_PROVIDER = Symbol('INVOICE_PAYMENT_LINK_PROVIDER');
/** Every method throws when Stripe can't be reached or gives no clear answer. */
export interface InvoicePaymentLinkProvider {
  create(request: CheckoutRequest): Promise<CheckoutResult>;
  /** Null when this account has no such session. */
  find(sessionId: string, stripeAccountId: string): Promise<CheckoutSession | null>;
  /** After `closed` nobody can pay it any more. `paid` means somebody already did. */
  close(sessionId: string, stripeAccountId: string): Promise<'closed' | 'paid'>;
}

/** Stripe's shortest is 30 minutes. The page itself keeps working, so a new one is a press away. */
const CHECKOUT_MINUTES = 60;

type StripeAnswer = { status: number; body: Record<string, any>; requestId: string | null };

/** https://docs.stripe.com/error-codes. A code that isn't here is 'other'. */
const REFUSALS: Record<string, CheckoutRefusalReason> = {
  amount_too_small: 'amount_too_small',
  amount_too_large: 'amount_too_large',
  capability_not_active: 'account_not_ready',
  payment_method_unactivated: 'account_not_ready',
  testmode_charges_only: 'account_not_ready',
  account_invalid: 'account_access',
};

const EMAIL = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/;
/** Filled in for the customer on the card page. Without it they type it there themselves. */
const wellFormed = (email: string | null): string | null => {
  const address = email?.trim() ?? '';
  return address.length <= 254 && EMAIL.test(address) ? address : null;
};

@Injectable()
export class StripeInvoicePaymentLinkProvider implements InvoicePaymentLinkProvider {
  async create(request: CheckoutRequest): Promise<CheckoutResult> {
    const amount = Math.round(Number(request.amountDue) * 100);
    if (!Number.isSafeInteger(amount) || amount < 1) throw new Error('Invoice has no payable balance');
    const form = new URLSearchParams({
      mode: 'payment',
      'payment_method_types[0]': 'card',
      'line_items[0][price_data][currency]': request.currency.toLowerCase(),
      'line_items[0][price_data][product_data][name]': `Invoice ${request.invoiceNumber}`,
      'line_items[0][price_data][product_data][description]':
        request.customerName?.trim() || 'Invoice Payment',
      'line_items[0][price_data][unit_amount]': String(amount),
      'line_items[0][quantity]': '1',
      expires_at: String(Math.floor(Date.now() / 1000) + CHECKOUT_MINUTES * 60),
      success_url: `${frontendOrigin()}/invoice/payment/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: request.returnUrl,
      'metadata[invoice_id]': String(request.invoiceId),
      'metadata[invoice_number]': request.invoiceNumber,
      'metadata[organization_id]': String(request.organizationId),
      'metadata[stripe_account_id]': request.stripeAccountId,
    });
    const email = wellFormed(request.customerEmail);
    if (email) form.set('customer_email', email);
    let answer = await this.request(
      '/v1/checkout/sessions', request.stripeAccountId, form, request.idempotencyKey,
    );
    if (email && answer.status >= 400
      && (answer.body.error?.code === 'email_invalid' || answer.body.error?.param === 'customer_email')) {
      // An address Stripe finds odd must not stop a payment.
      form.delete('customer_email');
      answer = await this.request(
        '/v1/checkout/sessions', request.stripeAccountId, form, `${request.idempotencyKey}:no-email`,
      );
    }
    const { status, body } = answer;
    if (status >= 400) return { kind: 'refused', refusal: this.refusal(answer) };
    if (!body.id || !body.url) throw new Error('Stripe returned no payment page');
    return { kind: 'ready', sessionId: String(body.id), url: String(body.url) };
  }

  private refusal({ status, body, requestId }: StripeAnswer): CheckoutRefusal {
    const word = (value: unknown) => (/^[\w[\].]{1,100}$/.test(String(value ?? '')) ? String(value) : null);
    const code = word(body.error?.code) ?? 'none';
    return { reason: REFUSALS[code] ?? 'other', code, status, param: word(body.error?.param), requestId };
  }

  async find(sessionId: string, stripeAccountId: string): Promise<CheckoutSession | null> {
    const { status, body } = await this.request(this.path(sessionId), stripeAccountId);
    // 403 is an account that is no longer connected. Neither can be paid into through us.
    if (status === 404 || status === 403) return null;
    if (status >= 400 || !['open', 'complete', 'expired'].includes(body.status)) {
      throw new Error('Stripe did not say what became of the payment page');
    }
    return {
      status: body.status,
      url: typeof body.url === 'string' ? body.url : null,
      amountCents: Number(body.amount_total),
      currency: String(body.currency ?? '').toUpperCase(),
      expiresAt: Number(body.expires_at) * 1000,
      paymentReference: typeof body.payment_intent === 'string' ? body.payment_intent : null,
    };
  }

  async close(sessionId: string, stripeAccountId: string): Promise<'closed' | 'paid'> {
    const { status } = await this.request(
      `${this.path(sessionId)}/expire`, stripeAccountId, new URLSearchParams(),
    );
    if (status < 400) return 'closed';
    // Stripe only closes an open one, so a refusal means it is over already. Which way matters.
    const session = await this.find(sessionId, stripeAccountId);
    if (session?.status === 'open') throw new Error('Stripe did not close the payment page');
    return session?.status === 'complete' ? 'paid' : 'closed';
  }

  private path(sessionId: string): string {
    return `/v1/checkout/sessions/${encodeURIComponent(sessionId)}`;
  }

  private async request(
    path: string,
    stripeAccountId: string,
    form?: URLSearchParams,
    idempotencyKey?: string,
  ): Promise<StripeAnswer> {
    const secret = process.env.STRIPE_SECRET_KEY?.trim();
    if (!secret) throw new Error('Stripe is not configured');
    const response = await fetch(`https://api.stripe.com${path}`, {
      method: form ? 'POST' : 'GET',
      headers: {
        Authorization: `Bearer ${secret}`,
        'Stripe-Account': stripeAccountId,
        ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
      ...(form ? { body: form.toString() } : {}),
      signal: AbortSignal.timeout(10_000),
    });
    // https://docs.stripe.com/api/errors: these say nothing about this payment.
    if (response.status >= 500 || [401, 409, 424, 429].includes(response.status)
      || (!response.ok && response.headers.get('Stripe-Should-Retry') === 'true')) {
      throw new StripeUnavailableError(response.status, response.status === 401);
    }
    return {
      status: response.status,
      requestId: response.headers.get('Request-Id'),
      body: await response.json().catch(() => ({})) as Record<string, any>,
    };
  }
}

export type InvoicePdfSnapshot = {
  /** What the page is titled and dated as. An invoice unless it says otherwise. */
  kind?: 'invoice' | 'estimate';
  invoice: Record<string, any>;
  settings: Record<string, any>;
};

export const INVOICE_PDF_RENDERER = Symbol('INVOICE_PDF_RENDERER');
export interface InvoicePdfRenderer {
  render(snapshot: InvoicePdfSnapshot): Promise<Buffer>;
}

export class InvoicePdfUnavailableError extends Error {
  constructor() {
    super('Invoice PDF renderer is unavailable');
    this.name = 'InvoicePdfUnavailableError';
  }
}

@Injectable()
export class LegacyInvoicePdfRenderer implements InvoicePdfRenderer {
  async render(snapshot: InvoicePdfSnapshot): Promise<Buffer> {
    const candidates = [
      resolve(process.cwd(), 'pdf-service/pdf.service.js'),
      resolve(process.cwd(), 'backend/pdf-service/pdf.service.js'),
      resolve(__dirname, '../../pdf-service/pdf.service.js'),
      resolve(__dirname, '../../../pdf-service/pdf.service.js'),
    ];
    const servicePath = candidates.find(existsSync);
    if (!servicePath) throw new InvoicePdfUnavailableError();
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const service = require(servicePath) as {
      isPDFAvailable(): boolean;
      generateInvoicePDF(invoice: Record<string, any>, settings: Record<string, any>): Promise<Buffer>;
    };
    if (!service.isPDFAvailable()) throw new InvoicePdfUnavailableError();
    return service.generateInvoicePDF(snapshot.invoice, snapshot.settings);
  }
}
