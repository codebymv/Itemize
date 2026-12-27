import { dayOf } from '@/lib/calendar-date';
import { saveCsv, type CsvValue } from '@/lib/csv';
import { getInvoicePaymentLedger, type PaymentLedgerFilters } from '@/services/invoicePaymentsApi';
import { getInvoices } from '@/services/invoicesApi';
import { getContactName } from './invoiceFormatters';

const PAGE = 100;

/** Walks every page behind the current filters, so the file holds the whole ledger and not just the screen. */
const everyRow = async <Row,>(
  load: (page: number) => Promise<{ rows: Row[]; totalPages: number }>,
): Promise<Row[]> => {
  const rows: Row[] = [];
  for (let page = 1, last = 1; page <= last; page += 1) {
    const result = await load(page);
    rows.push(...result.rows);
    last = result.totalPages;
  }
  return rows;
};

const day = (value?: string | null): string => (value ? dayOf(value) : '');

export const exportInvoicesCsv = async (
  organizationId: number,
  filters: { status?: string; search?: string },
): Promise<void> => {
  const invoices = await everyRow(async (page) => {
    const result = await getInvoices({
      page,
      limit: PAGE,
      search: filters.search || undefined,
      status: filters.status as Parameters<typeof getInvoices>[0]['status'],
    }, organizationId);
    return { rows: result.invoices, totalPages: result.pagination.totalPages };
  });
  saveCsv('invoices', [
    ['Invoice', 'Status', 'Customer', 'Email', 'Issued', 'Due', 'Currency', 'Subtotal', 'Tax', 'Discount', 'Total', 'Paid', 'Refunded', 'Balance'],
    ...invoices.map((invoice): CsvValue[] => [
      invoice.invoice_number, invoice.status, getContactName(invoice), invoice.customer_email,
      day(invoice.issue_date), day(invoice.due_date), invoice.currency, invoice.subtotal,
      invoice.tax_amount, invoice.discount_amount, invoice.total,
      invoice.amount_paid + invoice.amount_refunded, invoice.amount_refunded, invoice.amount_due,
    ]),
  ]);
};

export const exportPaymentsCsv = async (
  organizationId: number,
  filters: Omit<PaymentLedgerFilters, 'page' | 'pageSize'>,
): Promise<void> => {
  const rows = await everyRow(async (page) => {
    const { payments: result } = await getInvoicePaymentLedger(organizationId, { ...filters, page, pageSize: PAGE });
    return { rows: result.nodes, totalPages: result.pageInfo.totalPages };
  });
  // One that was entered by mistake is no payment, and a sum over the file must not count it. Asked for by itself, it is there.
  const payments = filters.status === 'cancelled' ? rows : rows.filter(({ status }) => status !== 'cancelled');
  saveCsv('payments', [
    ['Date', 'Status', 'Customer', 'Invoice', 'Method', 'Currency', 'Amount', 'Refunded', 'Notes'],
    ...payments.map((payment): CsvValue[] => [
      day(payment.paid_at ?? payment.created_at), payment.status === 'cancelled' ? 'entered by mistake' : payment.status,
      payment.contact_name || [payment.first_name, payment.last_name].filter(Boolean).join(' '),
      payment.invoice_number, payment.payment_method, payment.currency, payment.amount,
      payment.refunded_amount, payment.notes,
    ]),
  ]);
};
