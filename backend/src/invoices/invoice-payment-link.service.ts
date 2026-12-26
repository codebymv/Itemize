import { Injectable } from '@nestjs/common';
import { itemizeGraphqlError } from '../common/graphql-error';
import {
  InvoicePaymentLinkResult,
  InvoicePaymentLinkStatus,
} from './invoice-payment-link.types';
import { InvoicePaymentPageRepository } from './invoice-payment-page.repository';
import { InvoicePaymentPageService } from './invoice-payment-page.service';
import { InvoicesRepository } from './invoices.repository';

const KEY = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

/** The link an owner copies. It opens the same page as the button in the email. */
@Injectable()
export class InvoicePaymentLinkService {
  constructor(
    private readonly invoices: InvoicesRepository,
    private readonly pages: InvoicePaymentPageRepository,
    private readonly page: InvoicePaymentPageService,
  ) {}

  async create(
    organizationId: number,
    invoiceId: number,
    idempotencyKey: string,
  ): Promise<InvoicePaymentLinkResult> {
    if (!Number.isSafeInteger(invoiceId) || invoiceId < 1) {
      throw itemizeGraphqlError('id is invalid', 'BAD_USER_INPUT', {
        field: 'id', reason: 'INVALID_INVOICE_ID',
      });
    }
    const key = String(idempotencyKey ?? '').trim();
    if (!KEY.test(key)) {
      throw itemizeGraphqlError(
        'idempotencyKey must be 1-128 safe ASCII characters',
        'BAD_USER_INPUT',
        { field: 'idempotencyKey', reason: 'INVALID_IDEMPOTENCY_KEY' },
      );
    }
    const invoice = await this.pages.payable(organizationId, invoiceId);
    if (invoice.kind === 'not-found') {
      throw itemizeGraphqlError('Invoice not found', 'NOT_FOUND', { reason: 'INVOICE_NOT_FOUND' });
    }
    if (invoice.kind === 'not-payable') {
      throw itemizeGraphqlError('Invoice has no payable balance', 'CONFLICT', {
        reason: 'INVOICE_NOT_PAYABLE',
      });
    }
    if (!await this.invoices.findConnectedStripeAccountId(organizationId)) {
      throw itemizeGraphqlError(
        'Connect Stripe in Payments settings to accept card payments', 'CONFLICT',
        { reason: 'STRIPE_NOT_CONNECTED' },
      );
    }
    const page = await this.page.issue({
      organizationId,
      invoiceId,
      deliveryId: null,
      requestKey: `link:${key}`,
      amountDue: invoice.amountDue,
      currency: invoice.currency,
    });
    return {
      success: true,
      replayed: page.replayed,
      intentId: page.id,
      status: InvoicePaymentLinkStatus.READY,
      url: page.url,
      // There is no Stripe session until the customer presses Pay. A tab that still runs the web
      // version from before this page calls the link failed when this is empty, and only then uses it.
      sessionId: `page_${page.id}`,
    };
  }
}
