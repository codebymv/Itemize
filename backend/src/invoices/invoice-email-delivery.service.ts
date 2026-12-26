import { Inject, Injectable } from '@nestjs/common';
import { ActivationService } from '../activation/activation.service';
import {
  brandedTransactionalEmail,
  transactionalEmailAssetOrigin,
} from '../common/branded-transactional-email';
import { emailLimitMessage } from '../billing/email-allowance';
import { itemizeGraphqlError } from '../common/graphql-error';
import { replyToAddress } from '../common/reply-to-address';
import { clientEmailIdentity } from './client-email-identity';
import { SendInvoiceInput } from './invoice.inputs';
import {
  INVOICE_EMAIL_PROVIDER,
  INVOICE_PAYMENT_LINK_PROVIDER,
  INVOICE_PDF_RENDERER,
  InvoiceEmailProvider,
  InvoicePaymentLinkProvider,
  InvoicePdfRenderer,
} from './invoice-delivery.providers';
import {
  InvoiceEmailDeliveryStatus,
  InvoiceSendResult,
} from './invoice-email-delivery.types';
import {
  InvoiceEmailDeliveryRow,
  InvoiceEmailPreparation,
  InvoicesRepository,
} from './invoices.repository';

const KEY = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char] as string);

@Injectable()
export class InvoiceEmailDeliveryService {
  constructor(
    private readonly invoices: InvoicesRepository,
    @Inject(INVOICE_EMAIL_PROVIDER) private readonly email: InvoiceEmailProvider,
    @Inject(INVOICE_PAYMENT_LINK_PROVIDER) private readonly paymentLinks: InvoicePaymentLinkProvider,
    @Inject(INVOICE_PDF_RENDERER) private readonly pdf: InvoicePdfRenderer,
    private readonly activation: ActivationService,
  ) {}

  async status(organizationId: number, invoiceId: number): Promise<InvoiceSendResult | null> {
    const delivery = await this.invoices.latestEmailDelivery(organizationId,invoiceId);
    return delivery ? {...this.result(delivery,true),providerStatus:delivery.provider_status ?? null,canRetry:await this.invoices.emailDeliveryCanRetry(organizationId,delivery.id)} : null;
  }

  async retry(organizationId:number, deliveryId:number): Promise<InvoiceSendResult> {
    const delivery=await this.invoices.retryEmailDelivery(organizationId,deliveryId);
    if (!delivery) throw itemizeGraphqlError('This delivery needs review before retrying','CONFLICT');
    return this.result(delivery,true);
  }

  async send(
    organizationId: number,
    userId: number,
    invoiceId: number,
    input: SendInvoiceInput,
  ): Promise<InvoiceSendResult> {
    if (!Number.isSafeInteger(invoiceId) || invoiceId < 1) {
      throw itemizeGraphqlError('id is invalid', 'BAD_USER_INPUT', {
        field: 'id', reason: 'INVALID_INVOICE_ID',
      });
    }
    const options = this.options(input);
    const prepared = await this.invoices.prepareEmailDelivery(
      organizationId, userId, invoiceId, options.idempotencyKey, options,
    );
    const delivery = this.prepared(prepared);
    if (delivery.status === 'sent' || ['dead_letter', 'reconciliation_required'].includes(delivery.status)) {
      return this.result(delivery, true);
    }
    return this.attempt(organizationId, delivery.id, prepared.kind === 'replayed', userId);
  }

  async runDue(limit = 25): Promise<{ attempted: number; sent: number }> {
    const ids = await this.invoices.dueEmailDeliveryIds(Math.max(1, Math.min(limit, 100)));
    let sent = 0;
    for (const delivery of ids) {
      const result = await this.attempt(delivery.organizationId, delivery.id, false, null);
      if (result.emailSent) sent += 1;
    }
    return { attempted: ids.length, sent };
  }

  private async attempt(
    organizationId: number,
    deliveryId: number,
    replayed: boolean,
    userId: number | null,
  ): Promise<InvoiceSendResult> {
    let claimed = await this.invoices.claimEmailDelivery(organizationId, deliveryId);
    if (!claimed) {
      const current = await this.invoices.findEmailDelivery(organizationId, deliveryId);
      if (!current) throw new Error('Invoice email delivery disappeared');
      return this.result(current, true);
    }

    let paymentUrl = claimed.payment_url;
    if (claimed.payload.includePaymentLink && !paymentUrl) {
      const invoice = claimed.payload.invoice;
      try {
        const stripeAccountId = await this.invoices.findConnectedStripeAccountId(organizationId);
        const link = await this.paymentLinks.getOrCreate({
          invoiceId: claimed.invoice_id,
          invoiceNumber: String(invoice.invoice_number),
          organizationId,
          amountDue: String(invoice.amount_due),
          currency: String(invoice.currency || 'USD'),
          customerName: invoice.customer_name ? String(invoice.customer_name) : null,
          customerEmail: claimed.recipient_email,
          existingSessionId: invoice.stripe_payment_intent_id
            ? String(invoice.stripe_payment_intent_id) : null,
          idempotencyKey: `invoice-payment:${organizationId}:${claimed.id}:public-result-v1`,
          stripeAccountId,
        });
        if (link.kind === 'rejected') {
          return this.result(await this.invoices.failEmailDelivery(
            organizationId, deliveryId, link.message, false, claimed.attempt_count,
          ), replayed);
        }
        const linked = await this.invoices.recordPaymentLink(
          organizationId, deliveryId, link.sessionId, link.url, claimed.attempt_count, stripeAccountId,
        );
        if (!linked) {
          const current = await this.invoices.findEmailDelivery(organizationId, deliveryId);
          if (!current) throw new Error('Invoice email delivery disappeared');
          return this.result(current, true);
        }
        claimed = linked;
        paymentUrl = link.url;
      } catch (error) {
        return this.result(await this.invoices.failEmailDelivery(
          organizationId, deliveryId, this.error(error), true, claimed.attempt_count,
        ), replayed);
      }
    }

    let attachment: Buffer;
    try {
      attachment = await this.pdf.render({
        invoice: claimed.payload.invoice,
        settings: claimed.payload.settings,
      });
      if (!Buffer.isBuffer(attachment) || attachment.length === 0) {
        throw new Error('Invoice PDF renderer returned an empty attachment');
      }
    } catch (error) {
      return this.result(await this.invoices.failEmailDelivery(
        organizationId, deliveryId, this.error(error), false, claimed.attempt_count,
      ), replayed);
    }

    const business = claimed.payload.invoice.business as { email?: unknown } | null | undefined;
    const sender = this.sender(claimed);
    try {
      const provider = await this.email.send({
        organizationId,
        deliveryId,
        fromName: sender?.name,
        to: claimed.recipient_email,
        replyTo: replyToAddress(business?.email, claimed.payload.settings?.business_email),
        cc: claimed.payload.ccEmails,
        subject: claimed.subject,
        html: this.html(claimed, paymentUrl, sender),
        text: this.text(claimed, paymentUrl),
        filename: `${String(claimed.payload.invoice.invoice_number)}.pdf`,
        pdf: attachment,
        idempotencyKey: `invoice-email:${organizationId}:${claimed.id}`,
      });
      if (provider.kind === 'rejected') {
        return this.result(await this.invoices.failEmailDelivery(
          organizationId, deliveryId, provider.message, false, claimed.attempt_count,
        ), replayed);
      }
      const completed = await this.invoices.completeEmailDelivery(
        organizationId, deliveryId, provider.providerId, claimed.attempt_count,
      );
      if (completed.status === 'sent') {
        await this.activation.recordArtifactSent({
          organizationId,
          userId,
          artifactType: 'invoice',
          artifactId: Number(claimed.invoice_id),
          source: 'invoice_email_delivered',
        });
      }
      return this.result(completed, replayed);
    } catch (error) {
      return this.result(await this.invoices.failEmailDelivery(
        organizationId, deliveryId, this.error(error), true, claimed.attempt_count,
      ), replayed);
    }
  }

  private options(input: SendInvoiceInput) {
    const idempotencyKey = String(input.idempotencyKey ?? '').trim();
    if (!KEY.test(idempotencyKey)) {
      throw itemizeGraphqlError('idempotencyKey must be 1-128 safe ASCII characters', 'BAD_USER_INPUT', {
        field: 'idempotencyKey', reason: 'INVALID_IDEMPOTENCY_KEY',
      });
    }
    const subject = String(input.subject ?? '').trim();
    if (!subject || subject.length > 255) {
      throw itemizeGraphqlError('subject is invalid', 'BAD_USER_INPUT', {
        field: 'subject', reason: 'INVALID_INVOICE_EMAIL_SUBJECT',
      });
    }
    const message = String(input.message ?? '').trim();
    if (!message || message.length > 50_000) {
      throw itemizeGraphqlError('message is invalid', 'BAD_USER_INPUT', {
        field: 'message', reason: 'INVALID_INVOICE_EMAIL_MESSAGE',
      });
    }
    const ccEmails = [...new Set((input.ccEmails ?? []).map((value) => String(value).trim().toLowerCase()))];
    if (ccEmails.length > 20 || ccEmails.some((value) => !EMAIL.test(value))) {
      throw itemizeGraphqlError('ccEmails is invalid', 'BAD_USER_INPUT', {
        field: 'ccEmails', reason: 'INVALID_INVOICE_CC_EMAILS',
      });
    }
    const customerEmail = String(input.customerEmail ?? '').trim() || undefined;
    if (customerEmail && (customerEmail.length > 255 || !EMAIL.test(customerEmail))) {
      throw itemizeGraphqlError('customerEmail is invalid', 'BAD_USER_INPUT', {
        field: 'customerEmail', reason: 'INVALID_INVOICE_CUSTOMER_EMAIL',
      });
    }
    return {
      idempotencyKey, subject, message, ccEmails, customerEmail,
      includePaymentLink: Boolean(input.includePaymentLink),
      resend: Boolean(input.resend),
    };
  }

  private prepared(outcome: InvoiceEmailPreparation): InvoiceEmailDeliveryRow {
    if (outcome.kind === 'created' || outcome.kind === 'replayed') return outcome.delivery;
    if (outcome.kind === 'not-found') {
      throw itemizeGraphqlError('Invoice not found', 'NOT_FOUND', { reason: 'INVOICE_NOT_FOUND' });
    }
    if (outcome.kind === 'email-limit') {
      throw itemizeGraphqlError(emailLimitMessage(outcome.limit), 'FORBIDDEN', {
        reason: 'EMAIL_USAGE_LIMIT_EXCEEDED', limit: outcome.limit,
      });
    }
    if (outcome.kind === 'missing-email') {
      throw itemizeGraphqlError('Customer email is required to send invoice', 'BAD_USER_INPUT', {
        field: 'customerEmail', reason: 'INVOICE_CUSTOMER_EMAIL_REQUIRED',
      });
    }
    if (outcome.kind === 'idempotency-conflict') {
      throw itemizeGraphqlError(
        'idempotencyKey was already used for a different invoice send request',
        'CONFLICT',
        { field: 'idempotencyKey', reason: 'INVOICE_SEND_IDEMPOTENCY_CONFLICT' },
      );
    }
    if (outcome.kind === 'delivery-in-progress') {
      throw itemizeGraphqlError(
        'Invoice already has an unresolved delivery',
        'CONFLICT',
        { reason: 'INVOICE_DELIVERY_IN_PROGRESS' },
      );
    }
    throw itemizeGraphqlError('Invoice cannot be sent in its current status', 'CONFLICT', {
      reason: 'INVOICE_SEND_INVALID_STATE',
    });
  }

  private result(row: InvoiceEmailDeliveryRow, replayed: boolean): InvoiceSendResult {
    const status = row.status as InvoiceEmailDeliveryStatus;
    return {
      canRetry: false,
      success: status === InvoiceEmailDeliveryStatus.SENT,
      emailSent: status === InvoiceEmailDeliveryStatus.SENT,
      replayed,
      deliveryId: Number(row.id),
      status,
    };
  }

  /** The business on the invoice, or the workspace when it has none. The same choice the PDF makes. */
  private sender(delivery: InvoiceEmailDeliveryRow) {
    const business = delivery.payload.invoice.business as { name?: unknown; logo_url?: unknown } | null | undefined;
    const settings = delivery.payload.settings;
    return clientEmailIdentity(business?.name || settings?.business_name, business?.logo_url || settings?.logo_url);
  }

  private html(
    delivery: InvoiceEmailDeliveryRow,
    paymentUrl: string | null,
    sender: ReturnType<typeof clientEmailIdentity>,
  ): string {
    const message = escapeHtml(delivery.payload.message);
    return brandedTransactionalEmail({
      assetOrigin: transactionalEmailAssetOrigin(),
      sender,
      previewText: delivery.subject,
      heading: delivery.subject,
      bodyHtml: `<div style="white-space:pre-wrap">${message}</div>`,
      cta: paymentUrl ? { label: 'Pay invoice', url: paymentUrl } : undefined,
      showFooter: false,
    });
  }

  private text(delivery: InvoiceEmailDeliveryRow, paymentUrl: string | null): string {
    return [
      delivery.payload.message,
      paymentUrl ? `Pay invoice: ${paymentUrl}` : null,
    ].filter(Boolean).join('\n\n');
  }

  private frontendOrigin(): string {
    const fallback = process.env.NODE_ENV === 'production'
      ? 'https://itemize.cloud'
      : 'http://localhost:5173';
    try {
      const configured = new URL(process.env.FRONTEND_URL ?? fallback);
      return ['http:', 'https:'].includes(configured.protocol)
        ? configured.origin
        : fallback;
    } catch {
      return fallback;
    }
  }

  private error(error: unknown): string {
    return error instanceof Error ? error.message : 'Unknown provider failure';
  }
}
