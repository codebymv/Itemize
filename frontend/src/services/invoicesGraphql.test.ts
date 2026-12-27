import { beforeEach, describe, expect, it, vi } from 'vitest';
import { graphqlMutationRequest, graphqlRequest } from './graphqlClient';
import {
  cancelInvoiceViaGraphql,
  createInvoiceViaGraphql,
  createInvoicePaymentLinkViaGraphql,
  deleteInvoiceViaGraphql,
  getInvoiceViaGraphql,
  getInvoicesViaGraphql,
  reopenInvoiceViaGraphql,
  sendInvoiceViaGraphql,
  updateInvoiceViaGraphql,
} from './invoicesGraphql';

vi.mock('./graphqlClient', () => ({
  graphqlMutationRequest: vi.fn(),
  graphqlRequest: vi.fn(),
}));

const graphqlInvoice = (extra: Record<string, unknown> = {}) => ({
  id: 12,
  organizationId: 4,
  invoiceNumber: 'INV-00012',
  contactId: null,
  businessId: null,
  customerName: 'Ada',
  customerEmail: null,
  customerPhone: null,
  customerAddress: null,
  issueDate: '2026-07-18',
  dueDate: '2026-08-17',
  subtotal: '25.00',
  taxRate: '8.25',
  taxAmount: '2.06',
  discountAmount: '1.00',
  discountType: 'fixed',
  discountValue: '1.00',
  total: '26.06',
  amountPaid: '0.00',
  amountDue: '26.06',
  currency: 'USD',
  status: 'draft',
  paymentTerms: null,
  paymentInstructions: null,
  notes: null,
  termsAndConditions: null,
  stripeInvoiceId: null,
  stripePaymentIntentId: null,
  stripeHostedInvoiceUrl: null,
  stripePdfUrl: null,
  sentAt: null,
  viewedAt: null,
  paidAt: null,
  isRecurring: false,
  recurringInterval: null,
  parentInvoiceId: null,
  isRecurringSource: false,
  recurringTemplateId: null,
  recurringSourceTemplateId: null,
  customFields: {},
  createdById: 7,
  createdAt: '2026-07-18T12:00:00.000Z',
  updatedAt: '2026-07-18T12:00:00.000Z',
  contactFirstName: null,
  contactLastName: null,
  contactEmail: null,
  ...extra,
});

describe('core invoice GraphQL adapter', () => {
  beforeEach(() => vi.clearAllMocks());

  it('maps list filters, pagination, and decimal strings', async () => {
    vi.mocked(graphqlRequest).mockResolvedValue({
      invoices: {
        asOfDate: '2026-07-18',
        nodes: [graphqlInvoice()],
        pageInfo: { page: 2, pageSize: 10, total: 21, totalPages: 3 },
      },
    });
    await expect(
      getInvoicesViaGraphql({
        status: 'draft',
        contact_id: 9,
        search: 'Ada',
        page: 2,
        limit: 10,
      }, 4),
    ).resolves.toMatchObject({
      invoices: [{ tax_rate: 8.25, tax_amount: 2.06, total: 26.06, amount_due: 26.06 }],
      pagination: { page: 2, limit: 10, total: 21, totalPages: 3, asOfDate: '2026-07-18' },
    });
    expect(graphqlRequest).toHaveBeenCalledWith(
      expect.stringContaining('query Invoices'),
      {
        filter: { status: 'draft', contactId: 9, search: 'Ada' },
        page: { page: 2, pageSize: 10 },
      },
      4,
    );
  });

  it('maps recurring schedule relationships used by invoice identifiers', async () => {
    vi.mocked(graphqlRequest).mockResolvedValue({
      invoice: graphqlInvoice({
        isRecurringSource: true,
        recurringTemplateId: 41,
        recurringSourceTemplateId: 42,
        items: [],
        payments: [],
      }),
    });

    await expect(getInvoiceViaGraphql(12, 4)).resolves.toMatchObject({
      is_recurring_source: true,
      recurring_template_id: 41,
      recurring_source_template_id: 42,
    });
  });

  it('falls back during a rolling deploy when relationship fields are not live yet', async () => {
    vi.mocked(graphqlRequest)
      .mockRejectedValueOnce(new Error('Cannot query field "isRecurringSource" on type "Invoice".'))
      .mockResolvedValueOnce({
        invoices: {
          nodes: [graphqlInvoice({
            isRecurringSource: undefined,
            recurringTemplateId: undefined,
            recurringSourceTemplateId: undefined,
          })],
          pageInfo: { page: 1, pageSize: 50, total: 1, totalPages: 1 },
        },
      });

    await expect(getInvoicesViaGraphql({}, 4)).resolves.toMatchObject({
      invoices: [{ is_recurring_source: false }],
      pagination: { total: 1 },
    });
    expect(graphqlRequest).toHaveBeenCalledTimes(2);
  });

  it('reads invoices from a server that does not know refunds on an invoice yet', async () => {
    const older = new Error('Cannot query field "amountRefunded" on type "Invoice".');
    vi.mocked(graphqlRequest)
      .mockRejectedValueOnce(older)
      .mockResolvedValueOnce({
        invoices: {
          nodes: [graphqlInvoice({ amountRefunded: undefined })],
          pageInfo: { page: 1, pageSize: 50, total: 1, totalPages: 1 },
        },
      })
      .mockRejectedValueOnce(older)
      .mockResolvedValueOnce({ invoice: graphqlInvoice({ amountRefunded: undefined }) });

    await expect(getInvoicesViaGraphql({}, 4)).resolves.toMatchObject({ invoices: [{ amount_refunded: 0 }] });
    await expect(getInvoiceViaGraphql(12, 4)).resolves.toMatchObject({ amount_refunded: 0 });

    const asked = vi.mocked(graphqlRequest).mock.calls.map(([query]) => query.includes('amountRefunded'));
    expect(asked).toEqual([true, false, true, false]);
  });

  it('goes by what was paid while the server does not say yet which invoices can be deleted', async () => {
    vi.mocked(graphqlRequest)
      .mockRejectedValueOnce(new Error('Cannot query field "deletable" on type "Invoice".'))
      .mockResolvedValueOnce({
        invoices: {
          nodes: [
            graphqlInvoice({ deletable: undefined, amountPaid: '0.00' }),
            graphqlInvoice({ deletable: undefined, amountPaid: '10.00' }),
          ],
          pageInfo: { page: 1, pageSize: 50, total: 2, totalPages: 1 },
        },
      });
    await expect(getInvoicesViaGraphql({}, 4)).resolves
      .toMatchObject({ invoices: [{ deletable: true }, { deletable: false }] });
  });

  it('maps nested detail fields and normalizes payment strings', async () => {
    vi.mocked(graphqlRequest).mockResolvedValue({
      invoice: graphqlInvoice({
        items: [{
          id: 3,
          invoiceId: 12,
          productId: null,
          name: 'Service',
          description: null,
          quantity: '2.00',
          unitPrice: '12.50',
          taxRate: '5.00',
          taxAmount: '1.25',
          discountAmount: '0.00',
          total: '26.25',
          sortOrder: 0,
          productName: null,
        }],
        payments: [{
          id: 5,
          amount: '10.00',
          currency: 'USD',
          paymentMethod: 'CASH',
          status: 'SUCCEEDED',
          notes: null,
          paidAt: '2026-07-18T13:00:00.000Z',
          createdAt: '2026-07-18T13:00:00.000Z',
        }],
      }),
    });
    await expect(getInvoiceViaGraphql(12, 4)).resolves.toMatchObject({
      tax_rate: 8.25,
      tax_amount: 2.06,
      items: [{ quantity: 2, unit_price: 12.5 }],
      payments: [{
        amount: 10,
        payment_method: 'cash',
        status: 'succeeded',
        refund_amount: 0,
      }],
    });
  });

  it('says who cancelled an invoice and a payment, and what came in that is not on it', async () => {
    const at = '2026-12-26T18:00:00.000Z';
    const payment = { id: 5, amount: '900.00', currency: 'USD', paymentMethod: 'CHECK', status: 'CANCELLED', notes: null, paidAt: null, createdAt: at };
    vi.mocked(graphqlRequest).mockResolvedValue({ invoice: graphqlInvoice({
      status: 'cancelled', cancelledAt: at, cancelledByName: 'Matteo Sample', heldPayment: { amount: '552.00', currency: 'USD', at },
      payments: [{ ...payment, cancelledAt: at, cancelledByName: 'Matteo Sample' }, { ...payment, status: 'SUCCEEDED', cancelledAt: null, cancelledByName: null }],
    }) });
    const invoice = await getInvoiceViaGraphql(12, 4);
    expect(invoice).toMatchObject({ cancelled_at: at, cancelled_by_name: 'Matteo Sample', held_payment: { amount: 552, currency: 'USD', at } });
    expect(invoice.payments![0]).toMatchObject({ status: 'cancelled', cancelled_at: at, cancelled_by_name: 'Matteo Sample' });
    expect(invoice.payments![1]).not.toHaveProperty('cancelled_at');
  });

  it('cancels an invoice and opens it again', async () => {
    vi.mocked(graphqlMutationRequest).mockResolvedValueOnce({ cancelInvoice: { id: 12 } }).mockResolvedValueOnce({ reopenInvoice: { amountDue: '26.06' } });
    await cancelInvoiceViaGraphql(12, 4);
    await expect(reopenInvoiceViaGraphql(12, 4)).resolves.toEqual({ amount_due: 26.06 });
    expect(graphqlMutationRequest).toHaveBeenNthCalledWith(1, expect.stringContaining('cancelInvoice(id: $id)'), { id: 12 }, 4);
    expect(graphqlMutationRequest).toHaveBeenNthCalledWith(2, expect.stringContaining('reopenInvoice(id: $id)'), { id: 12 }, 4);
  });

  it('maps protected create/update/delete mutations', async () => {
    vi.mocked(graphqlMutationRequest)
      .mockResolvedValueOnce({ createInvoice: graphqlInvoice() })
      .mockResolvedValueOnce({ updateInvoice: graphqlInvoice() })
      .mockResolvedValueOnce({
        deleteInvoice: { success: true, deletedId: 12 },
      });
    const items = [{
      name: 'Service',
      quantity: 2,
      unit_price: 12.5,
      tax_rate: 5,
    }];
    await createInvoiceViaGraphql({
      items,
      discount_type: 'fixed',
      discount_value: 1,
      tax_rate: 8.25,
      payment_terms: 30,
    }, 'invoice-create-12', 4);
    await updateInvoiceViaGraphql(12, { notes: 'Updated', items }, 4);
    await expect(deleteInvoiceViaGraphql(12, 4))
      .resolves.toEqual({ success: true });
    expect(graphqlMutationRequest).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining('mutation CreateInvoice'),
      {
        input: expect.objectContaining({
          items: [{
            name: 'Service',
            quantity: '2',
            unitPrice: '12.5',
            taxRate: '5',
          }],
          discountValue: '1',
          taxRate: '8.25',
          paymentTerms: '30',
        }),
        idempotencyKey: 'invoice-create-12',
      },
      4,
    );
    expect(graphqlMutationRequest).toHaveBeenNthCalledWith(
      3,
      expect.stringContaining('mutation DeleteInvoice'),
      { id: 12 },
      4,
    );
  });

  it('sends with a caller-stable key and reloads only confirmed delivery', async () => {
    vi.mocked(graphqlMutationRequest).mockResolvedValue({
      sendInvoice: { success: true, emailSent: true, status: 'SENT' },
    });
    vi.mocked(graphqlRequest).mockResolvedValue({
      invoice: graphqlInvoice({ status: 'sent' }),
    });
    await expect(sendInvoiceViaGraphql(12, {
      subject: 'Your invoice',
      message: 'Please pay.',
      ccEmails: ['owner@example.com'],
      includePaymentLink: true,
      resend: true,
    }, 4, 'stable-send-key')).resolves.toMatchObject({
      id: 12, status: 'sent', emailSent: true,
    });
    expect(graphqlMutationRequest).toHaveBeenCalledWith(
      expect.stringContaining('mutation SendInvoice'),
      {
        id: 12,
        input: {
          idempotencyKey: 'stable-send-key',
          subject: 'Your invoice',
          message: 'Please pay.',
          ccEmails: ['owner@example.com'],
          includePaymentLink: true,
          resend: true,
        },
      },
      4,
    );
  });

  it('rejects unconfirmed invoice delivery without reloading stale state', async () => {
    vi.mocked(graphqlMutationRequest).mockResolvedValue({
      sendInvoice: { success: false, emailSent: false, status: 'RETRY' },
    });
    await expect(sendInvoiceViaGraphql(12, {
      subject: 'Your invoice', message: 'Please pay.',
    }, 4, 'retry-key')).rejects.toThrow('Email is queued for another delivery attempt.');
    expect(graphqlRequest).not.toHaveBeenCalled();
  });

  it('creates a payment link with a caller-stable idempotency key', async () => {
    vi.mocked(graphqlMutationRequest).mockResolvedValue({
      createInvoicePaymentLink: {
        success: true,
        status: 'READY',
        url: 'https://app.test/pay/private',
      },
    });

    await expect(createInvoicePaymentLinkViaGraphql(
      12, 4, 'stable-payment-link-key',
    )).resolves.toEqual({
      url: 'https://app.test/pay/private',
    });
    expect(graphqlMutationRequest).toHaveBeenCalledWith(
      expect.stringContaining('mutation CreateInvoicePaymentLink'),
      { id: 12, input: { idempotencyKey: 'stable-payment-link-key' } },
      4,
    );
  });

  it('does not expose an unconfirmed payment link', async () => {
    vi.mocked(graphqlMutationRequest).mockResolvedValue({
      createInvoicePaymentLink: {
        success: false,
        status: 'RECONCILIATION_REQUIRED',
        url: null,
      },
    });

    await expect(createInvoicePaymentLinkViaGraphql(
      12, 4, 'ambiguous-payment-link-key',
    )).rejects.toThrow('not confirmed (RECONCILIATION_REQUIRED)');
  });
});
