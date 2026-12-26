import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { publicLogoUrl, storedLogo } from '../invoice-logo-cleanup/invoice-logo-file';
import { InvoiceCheckoutService } from './invoice-checkout.service';
import { InvoicePaymentPageRepository, PaymentPageRow } from './invoice-payment-page.repository';
import {
  invoicePaymentPageToken,
  invoicePaymentPageTokenHash,
  invoicePaymentPageUrl,
} from './invoice-payment-page.token';

/** What the invoice is at this moment. The page is always in exactly one of these. */
export type PaymentPageState =
  | 'due'
  /** Something is owed, but the business can't take cards now. */
  | 'due_no_card'
  /** A card payment arrived that doesn't fit the invoice, and people are looking at it. */
  | 'in_review'
  | 'paid'
  /**
   * Some of the money went back. What the invoice counts as due then includes that money,
   * so nobody is asked for it here.
   */
  | 'part_refunded'
  | 'refunded'
  | 'cancelled'
  | 'nothing_due';

export type PaymentPage = {
  state: PaymentPageState;
  business: { name: string; phone: string | null; email: string | null; logoUrl: string | null };
  invoice: {
    number: string;
    currency: string;
    total: string;
    amountPaid: string;
    amountDue: string;
    dueDate: string | null;
    paidAt: Date | null;
  };
  /** What the customer was told with this link, when it isn't what is due now. */
  told: { amount: string; currency: string; at: Date; byEmail: boolean } | null;
  held: { amount: string; currency: string; at: string } | null;
  refund: { paid: string; refunded: string; at: string | null } | null;
};

export type PaymentPress =
  | { outcome: 'checkout'; url: string }
  | { outcome: 'changed' | 'confirming' | 'refused' | 'unreachable'; page: PaymentPage };

const cents = (value: string): number => Math.round(Number(value) * 100);

@Injectable()
export class InvoicePaymentPageService {
  constructor(
    private readonly pages: InvoicePaymentPageRepository,
    private readonly checkout: InvoiceCheckoutService,
  ) {}

  /** A link for one invoice. The same request key gives the same link again. */
  async issue(page: {
    organizationId: number;
    invoiceId: number;
    deliveryId: number | null;
    requestKey: string;
    amountDue: string;
    currency: string;
  }): Promise<{ id: number; url: string; replayed: boolean }> {
    const token = invoicePaymentPageToken(page.organizationId, page.invoiceId, page.requestKey);
    const stored = await this.pages.issue({
      organizationId: page.organizationId,
      invoiceId: page.invoiceId,
      deliveryId: page.deliveryId,
      tokenHash: String(invoicePaymentPageTokenHash(token)),
      amountDue: page.amountDue,
      currency: page.currency,
    });
    return { ...stored, url: invoicePaymentPageUrl(token) };
  }

  async open(token: string): Promise<PaymentPage> {
    return this.present(await this.find(token));
  }

  async pay(token: string, body: { amount?: unknown; currency?: unknown }): Promise<PaymentPress> {
    const seen = { amount: String(body?.amount ?? ''), currency: String(body?.currency ?? '') };
    if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(seen.amount) || !/^[A-Za-z]{3}$/.test(seen.currency)) {
      throw new BadRequestException('The amount to pay is missing');
    }
    const row = await this.find(token);
    if (this.state(row) !== 'due') return { outcome: 'changed', page: this.present(row) };
    const result = await this.checkout.start(
      row.organization_id, row.invoice_id, seen, invoicePaymentPageUrl(token),
    );
    if (result.kind === 'checkout') return { outcome: 'checkout', url: result.url };
    return { outcome: result.kind, page: await this.open(token) };
  }

  private async find(token: string): Promise<PaymentPageRow> {
    const hash = invoicePaymentPageTokenHash(token);
    const row = hash ? await this.pages.find(hash) : null;
    if (!row) throw new NotFoundException('This payment link does not work any more');
    return row;
  }

  private state(row: PaymentPageRow): PaymentPageState {
    if (row.status === 'paid') return 'paid';
    if (row.status === 'refunded') return 'refunded';
    if (row.status === 'cancelled') return 'cancelled';
    if (cents(row.amount_due) <= 0) return 'nothing_due';
    if (row.held) return 'in_review';
    if (row.refund) return 'part_refunded';
    return row.card_payments ? 'due' : 'due_no_card';
  }

  private present(row: PaymentPageRow): PaymentPage {
    const logo = storedLogo(row.business_logo_url);
    const differs = cents(row.told_amount) !== cents(row.amount_due)
      || row.told_currency.toUpperCase() !== row.currency.toUpperCase();
    return {
      state: this.state(row),
      business: {
        name: row.business_name,
        phone: row.business_phone,
        email: row.business_email,
        logoUrl: logo ? publicLogoUrl(logo) : null,
      },
      invoice: {
        number: row.invoice_number,
        currency: row.currency.toUpperCase(),
        total: row.total,
        amountPaid: row.amount_paid,
        amountDue: row.amount_due,
        dueDate: row.due_date,
        paidAt: row.paid_at,
      },
      told: differs
        ? { amount: row.told_amount, currency: row.told_currency, at: row.told_at, byEmail: row.by_email }
        : null,
      held: row.held,
      refund: row.refund,
    };
  }
}
