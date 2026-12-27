import { beforeEach, expect, it, vi } from 'vitest';
import { exportInvoicesCsv, exportPaymentsCsv } from './exportLedger';

const api = vi.hoisted(() => ({ getInvoices: vi.fn(), ledger: vi.fn(), saveCsv: vi.fn() }));
vi.mock('@/services/invoicesApi', () => ({ getInvoices: api.getInvoices }));
vi.mock('@/services/invoicePaymentsApi', () => ({ getInvoicePaymentLedger: api.ledger }));
vi.mock('@/lib/csv', () => ({ saveCsv: api.saveCsv }));

beforeEach(() => vi.clearAllMocks());

it('writes every page of invoices behind the current filters', async () => {
  api.getInvoices.mockImplementation(async ({ page }: { page: number }) => ({
    invoices: [{
      invoice_number: `INV-${page}`, status: 'sent', customer_name: 'Dana Reyes', customer_email: 'dana@example.com',
      issue_date: '2026-12-01T00:00:00.000Z', due_date: '2026-12-31', currency: 'EUR', subtotal: 100,
      tax_amount: 8, discount_amount: 0, total: 108, amount_paid: 8, amount_refunded: 0, amount_due: 100,
    }],
    pagination: { totalPages: 3 },
  }));
  await exportInvoicesCsv(7, { status: 'unpaid', search: '' });
  expect(api.getInvoices).toHaveBeenCalledTimes(3);
  expect(api.getInvoices).toHaveBeenLastCalledWith({ page: 3, limit: 100, search: undefined, status: 'unpaid' }, 7);
  const [name, rows] = api.saveCsv.mock.calls[0];
  expect(name).toBe('invoices');
  expect(rows).toHaveLength(4);
  expect(rows[1]).toEqual(['INV-1', 'sent', 'Dana Reyes', 'dana@example.com', '2026-12-01', '2026-12-31', 'EUR', 100, 8, 0, 108, 8, 0, 100]);
});

it('exports what was given back beside what was paid, so total less paid is the balance', async () => {
  api.getInvoices.mockResolvedValue({
    invoices: [{
      invoice_number: 'INV-1', status: 'partial', customer_name: 'Dana Reyes', customer_email: 'dana@example.com',
      issue_date: '2026-12-01', due_date: '2026-12-31', currency: 'USD', subtotal: 1000,
      tax_amount: 0, discount_amount: 0, total: 1000, amount_paid: 400, amount_refunded: 100, amount_due: 500,
    }],
    pagination: { totalPages: 1 },
  });
  await exportInvoicesCsv(7, {});
  const [head, row] = api.saveCsv.mock.calls[0][1];
  expect(head.slice(-4)).toEqual(['Total', 'Paid', 'Refunded', 'Balance']);
  expect(row.slice(-4)).toEqual([1000, 500, 100, 500]);
});

it('writes the day a payment came in where the reader is, as the page does', async () => {
  const row = { status: 'succeeded', payment_method: 'check', currency: 'USD', amount: 50, refunded_amount: 0 };
  const evening = new Date(2026, 11, 5, 23, 30).toISOString();
  api.ledger.mockResolvedValue({ payments: { nodes: [{ ...row, paid_at: evening }, { ...row, paid_at: '2026-12-14T00:00:00.000Z' }], pageInfo: { totalPages: 1 } } });
  await exportPaymentsCsv(7, { period: 'all' });
  expect(api.saveCsv.mock.calls[0][1].slice(1).map(([day]: unknown[]) => day)).toEqual(['2026-12-05', '2026-12-14']);
});

it('leaves out what was entered by mistake, unless that is what was asked for', async () => {
  const row = { paid_at: '2026-12-02T00:00:00.000Z', created_at: '2026-12-01', invoice_number: 'INV-1', payment_method: 'check', currency: 'USD', amount: 50, refunded_amount: 0 };
  api.ledger.mockResolvedValue({ payments: { nodes: [{ ...row, status: 'succeeded' }, { ...row, status: 'cancelled', amount: 900 }], pageInfo: { totalPages: 1 } } });
  await exportPaymentsCsv(7, { period: 'all' });
  await exportPaymentsCsv(7, { period: 'all', status: 'cancelled' });
  const amounts = api.saveCsv.mock.calls.map(([, rows]) => rows.slice(1).map((cells: unknown[]) => [cells[1], cells[6]]));
  expect(amounts[0]).toEqual([['succeeded', 50]]);
  expect(amounts[1]).toContainEqual(['entered by mistake', 900]);
});

it('writes payments with what they were for, and saves nothing when a page fails', async () => {
  api.ledger.mockResolvedValueOnce({ payments: {
    nodes: [{ paid_at: '2026-12-02T10:00:00.000Z', created_at: '2026-12-01', status: 'succeeded', first_name: 'Dana', last_name: 'Reyes',
      invoice_number: 'INV-1', payment_method: 'check', currency: 'USD', amount: 50, refunded_amount: 0, notes: 'Deposit' }],
    pageInfo: { totalPages: 1 },
  } });
  await exportPaymentsCsv(7, { period: 'all' });
  expect(api.saveCsv.mock.calls[0][1][1]).toEqual(['2026-12-02', 'succeeded', 'Dana Reyes', 'INV-1', 'check', 'USD', 50, 0, 'Deposit']);
  api.ledger.mockRejectedValueOnce(new Error('offline'));
  await expect(exportPaymentsCsv(7, { period: 'all' })).rejects.toThrow('offline');
  expect(api.saveCsv).toHaveBeenCalledTimes(1);
});
