import { beforeEach, describe, expect, it, vi } from 'vitest';
import { graphqlMutationRequest, graphqlRequest } from './graphqlClient';
import {
  convertEstimateToInvoiceViaGraphql, createEstimateViaGraphql,
  deleteEstimateViaGraphql, getEstimateViaGraphql, getEstimatesViaGraphql,
  sendEstimateViaGraphql,
} from './estimatesGraphql';

vi.mock('./graphqlClient', () => ({
  graphqlMutationRequest: vi.fn(),
  graphqlRequest: vi.fn(),
}));

const row = (extra: Record<string, unknown> = {}) => ({
  id: 8, organizationId: 4, estimateNumber: 'EST-00008',
  contactId: 9, businessId: null, customerName: 'Ada',
  customerEmail: null, customerPhone: null, customerAddress: null,
  issueDate: '2026-07-19', validUntil: '2026-08-18',
  subtotal: '25.00', taxAmount: '2.00', discountAmount: '1.00',
  discountType: 'fixed', discountValue: '1.00', total: '26.00',
  currency: 'USD', status: 'draft', notes: null, termsAndConditions: null,
  sentAt: null, viewedAt: null, acceptedAt: null, declinedAt: null,
  convertedInvoiceId: null, customFields: {}, createdById: 7,
  createdAt: '2026-07-19T00:00:00.000Z',
  updatedAt: '2026-07-19T00:00:00.000Z',
  contactFirstName: 'Ada', contactLastName: 'Lovelace',
  contactEmail: 'ada@example.com', ...extra,
});

describe('estimate GraphQL adapter', () => {
  beforeEach(() => vi.clearAllMocks());

  it('maps list filters, pagination, and decimals', async () => {
    vi.mocked(graphqlRequest).mockResolvedValue({
      estimates: {
        asOfDate: '2026-07-18',
        nodes: [row({emailDeliveryStatus: 'bounced'})],
        pageInfo: { page: 2, pageSize: 10, total: 21, totalPages: 3 },
      },
    });
    const result = await getEstimatesViaGraphql({
      status: 'draft', contact_id: 9, search: 'Ada', page: 2, limit: 10,
    }, 4);
    expect(result.estimates[0]).toMatchObject({
      estimate_number: 'EST-00008', subtotal: 25, total: 26, email_delivery_status: 'bounced',
    });
    expect(result.pagination).toEqual({ page: 2, limit: 10, total: 21, totalPages: 3, asOfDate: '2026-07-18' });
    expect(vi.mocked(graphqlRequest).mock.calls[0][1]).toEqual({
      filter: { status: 'draft', contactId: 9, search: 'Ada' },
      page: { page: 2, pageSize: 10 },
    });
  });

  it('maps nested detail and protected create/delete mutations', async () => {
    vi.mocked(graphqlRequest).mockResolvedValue({
      estimate: row({
        items: [{
          id: 1, estimateId: 8, organizationId: 4, productId: null,
          productName: null, name: 'Service', description: null,
          quantity: '2.00', unitPrice: '12.50', taxRate: '8.00',
          taxAmount: '2.00', discountAmount: '0.00', total: '27.00',
          sortOrder: 0, createdAt: '2026-07-19T00:00:00.000Z',
          updatedAt: '2026-07-19T00:00:00.000Z',
        }],
      }),
    });
    expect((await getEstimateViaGraphql(8, 4)).items?.[0]).toMatchObject({
      quantity: 2, unit_price: 12.5, tax_amount: 2,
    });
    vi.mocked(graphqlMutationRequest)
      .mockResolvedValueOnce({ createEstimate: row() })
      .mockResolvedValueOnce({ deleteEstimate: { success: true, deletedId: 8 } });
    await createEstimateViaGraphql({
      contact_id: 9,
      discount_type: 'fixed',
      discount_value: 1,
      items: [{ name: 'Service', quantity: 2, unit_price: 12.5, tax_rate: 8 }],
    }, 'estimate-create-8', 4);
    expect(vi.mocked(graphqlMutationRequest).mock.calls[0][1]).toEqual({
      input: {
        contactId: 9, discountType: 'fixed', discountValue: '1',
        items: [{ name: 'Service', quantity: '2', unitPrice: '12.5', taxRate: '8' }],
      },
      idempotencyKey: 'estimate-create-8',
    });
    await expect(deleteEstimateViaGraphql(8, 4)).resolves.toEqual({ success: true });
  });

  it('maps protected conversion back to the retained response shape', async () => {
    vi.mocked(graphqlMutationRequest).mockResolvedValue({
      convertEstimateToInvoice: {
        success: true,
        invoiceId: 19,
        invoiceNumber: 'INV-00019',
      },
    });
    await expect(convertEstimateToInvoiceViaGraphql(8, 4)).resolves.toEqual({
      invoice_id: 19,
      invoice_number: 'INV-00019',
    });
    expect(vi.mocked(graphqlMutationRequest).mock.calls[0][1]).toEqual({ id: 8 });
    expect(vi.mocked(graphqlMutationRequest).mock.calls[0][2]).toBe(4);
  });

  it('sends with a stable caller key and rejects unconfirmed delivery', async () => {
    vi.mocked(graphqlMutationRequest)
      .mockResolvedValueOnce({
        sendEstimate: { success: true, emailSent: true, status: 'SENT' },
      })
      .mockResolvedValueOnce({
        sendEstimate: { success: false, emailSent: false, status: 'RETRY' },
      });
    await expect(sendEstimateViaGraphql(8, 4, 'estimate-request-1')).resolves.toBeUndefined();
    expect(vi.mocked(graphqlMutationRequest).mock.calls[0][1]).toEqual({
      id: 8, idempotencyKey: 'estimate-request-1',
    });
    await expect(sendEstimateViaGraphql(8, 4, 'estimate-request-2'))
      .rejects.toThrow('Estimate email delivery is RETRY');
    vi.mocked(graphqlMutationRequest).mockResolvedValueOnce({
      sendEstimate: { success: false, emailSent: false, status: 'DEAD_LETTER' },
    });
    await expect(sendEstimateViaGraphql(8, 4, 'estimate-request-2'))
      .rejects.toMatchObject({ name: 'EstimateDeliveryRejected' });
  });

  it('sends one that ran out again with its new last day', async () => {
    vi.mocked(graphqlMutationRequest).mockResolvedValue({ sendEstimate: { success: true, emailSent: true, status: 'SENT' } });
    await sendEstimateViaGraphql(8, 4, 'estimate-request-3', '2027-01-25');
    const [document, variables] = vi.mocked(graphqlMutationRequest).mock.calls.at(-1)!;
    expect(document).toContain('validUntil: $validUntil');
    expect(variables).toEqual({ id: 8, idempotencyKey: 'estimate-request-3', validUntil: '2027-01-25' });
  });

  it('knows who a single estimate is from', async () => {
    vi.mocked(graphqlRequest).mockResolvedValue({ estimate: row({ items: [], sender: { name: 'Cedar', email: null, logoUrl: 'logos/a.png' } }) });
    expect((await getEstimateViaGraphql(8, 4)).sender).toEqual({ name: 'Cedar', email: undefined, logo_url: 'logos/a.png' });
    expect(vi.mocked(graphqlRequest).mock.lastCall?.[0]).toContain('emails { sentAt to }');
    const emails = [{ sentAt: '2026-12-10T17:00:00.000Z', to: 'nadia@example.com' }];
    vi.mocked(graphqlRequest).mockResolvedValue({ estimate: row({ items: [], emails }) });
    expect((await getEstimateViaGraphql(8, 4)).emails).toEqual(emails);
  });
});
