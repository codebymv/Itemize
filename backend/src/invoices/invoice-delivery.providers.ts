import { Pool } from 'pg';
import { PG_POOL } from '../database/database.module';
import { clientEmailSender } from '../common/client-email-sender';
import { DurableEmailError, sendDurableEmail } from '../common/durable-email';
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

export type PaymentLinkRequest = {
  invoiceId: number;
  invoiceNumber: string;
  organizationId: number;
  amountDue: string;
  currency: string;
  customerName: string | null;
  customerEmail: string | null;
  existingSessionId: string | null;
  idempotencyKey: string;
  stripeAccountId: string | null;
};

export type PaymentLinkResult =
  | { kind: 'ready'; sessionId: string; url: string }
  | { kind: 'rejected'; message: string };

export const INVOICE_PAYMENT_LINK_PROVIDER = Symbol('INVOICE_PAYMENT_LINK_PROVIDER');
export interface InvoicePaymentLinkProvider {
  getOrCreate(request: PaymentLinkRequest): Promise<PaymentLinkResult>;
}

const CONNECTED_ACCOUNT = /^acct_[A-Za-z0-9]+$/;

@Injectable()
export class StripeInvoicePaymentLinkProvider implements InvoicePaymentLinkProvider {
  async getOrCreate(request: PaymentLinkRequest): Promise<PaymentLinkResult> {
    const secret = process.env.STRIPE_SECRET_KEY?.trim();
    if (!secret) return { kind: 'rejected', message: 'Stripe is not configured' };
    const stripeAccountId = request.stripeAccountId?.trim() || '';
    if (!CONNECTED_ACCOUNT.test(stripeAccountId)) {
      return {
        kind: 'rejected',
        message: 'Connect Stripe in Payments settings to accept card payments',
      };
    }
    const amount = Math.round(Number(request.amountDue) * 100);
    if (!Number.isSafeInteger(amount) || amount < 1) {
      return { kind: 'rejected', message: 'Invoice has no payable balance' };
    }
    if (request.existingSessionId) {
      const origin = this.frontendOrigin();
      const successUrl = `${origin}/invoice/payment/success?session_id={CHECKOUT_SESSION_ID}`;
      const cancelUrl = `${origin}/invoice/payment/cancelled`;
      const existing = await this.request(
        `/v1/checkout/sessions/${encodeURIComponent(request.existingSessionId)}`,
        secret,
        undefined,
        undefined,
        stripeAccountId,
      );
      const metadata = existing.body.metadata as Record<string, unknown> | undefined;
      if (
        existing.ok && existing.body.status === 'open' && existing.body.url &&
        Number(existing.body.amount_total) === amount &&
        String(existing.body.currency ?? '').toUpperCase() === request.currency.toUpperCase() &&
        String(metadata?.invoice_id ?? '') === String(request.invoiceId) &&
        String(metadata?.organization_id ?? '') === String(request.organizationId) &&
        existing.body.success_url === successUrl &&
        existing.body.cancel_url === cancelUrl
      ) {
        return {
          kind: 'ready', sessionId: request.existingSessionId,
          url: String(existing.body.url),
        };
      }
    }
    const origin = this.frontendOrigin();
    const form = new URLSearchParams({
      mode: 'payment',
      'payment_method_types[0]': 'card',
      'line_items[0][price_data][currency]': request.currency.toLowerCase(),
      'line_items[0][price_data][product_data][name]': `Invoice ${request.invoiceNumber}`,
      'line_items[0][price_data][product_data][description]':
        request.customerName || 'Invoice Payment',
      'line_items[0][price_data][unit_amount]': String(amount),
      'line_items[0][quantity]': '1',
      success_url: `${origin}/invoice/payment/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/invoice/payment/cancelled`,
      'metadata[invoice_id]': String(request.invoiceId),
      'metadata[invoice_number]': request.invoiceNumber,
      'metadata[organization_id]': String(request.organizationId),
      'metadata[stripe_account_id]': stripeAccountId,
    });
    if (request.customerEmail) form.set('customer_email', request.customerEmail);
    const created = await this.request(
      '/v1/checkout/sessions',
      secret,
      form,
      request.idempotencyKey,
      stripeAccountId,
    );
    if (!created.ok || !created.body.id || !created.body.url) {
      return {
        kind: 'rejected',
        message: String(created.body.error?.message || 'Stripe rejected payment-link creation'),
      };
    }
    return { kind: 'ready', sessionId: String(created.body.id), url: String(created.body.url) };
  }

  private async request(
    path: string,
    secret: string,
    form?: URLSearchParams,
    idempotencyKey?: string,
    stripeAccountId?: string,
  ): Promise<{ ok: boolean; body: Record<string, any> }> {
    const response = await fetch(`https://api.stripe.com${path}`, {
      method: form ? 'POST' : 'GET',
      headers: {
        Authorization: `Bearer ${secret}`,
        ...(stripeAccountId ? { 'Stripe-Account': stripeAccountId } : {}),
        ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
      ...(form ? { body: form.toString() } : {}),
      signal: AbortSignal.timeout(10_000),
    });
    return {
      ok: response.ok,
      body: await response.json().catch(() => ({})) as Record<string, any>,
    };
  }

  private frontendOrigin(): string {
    try {
      const url = new URL(process.env.FRONTEND_URL || 'http://localhost:5173');
      return ['http:', 'https:'].includes(url.protocol) ? url.origin : 'http://localhost:5173';
    } catch {
      return 'http://localhost:5173';
    }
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
