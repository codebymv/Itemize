import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { InvoiceEditorPage } from './InvoiceEditorPage';

const api = vi.hoisted(() => ({
  bootstrap: vi.fn(), getInvoice: vi.fn(), createInvoice: vi.fn(), updateInvoice: vi.fn(), sendInvoice: vi.fn(),
}));
vi.mock('@/services/salesDocumentEditorGraphql', () => ({ getInvoiceEditorBootstrapViaGraphql: api.bootstrap }));
vi.mock('@/services/invoicesApi', () => ({
  getInvoice: api.getInvoice, createInvoice: api.createInvoice, updateInvoice: api.updateInvoice,
  sendInvoice: api.sendInvoice, downloadInvoicePdf: vi.fn(), getProducts: vi.fn().mockResolvedValue([]),
  getPaymentSettings: vi.fn().mockResolvedValue({ stripe_connected: false }),
}));
vi.mock('./components/InvoiceDeliveryStatus', async () => {
  const { useEffect } = await import('react');
  return { InvoiceDeliveryStatus: ({ onBlocked }: { onBlocked: (value: boolean) => void }) => { useEffect(() => onBlocked(false), [onBlocked]); return null; } };
});
vi.mock('./components/ProductCatalogPicker', () => ({
  ProductCatalogPicker: ({ label, onSelect }: { label: string; onSelect: (product: object) => void }) => (
    <button type="button" onClick={() => onSelect({ id: 5, name: 'Sealant', price: 50, tax_rate: 6 })}>{label}</button>
  ),
}));
vi.mock('@/hooks/useOrganization', () => ({ useOrganization: () => ({ organizationId: 42, organization: { name: 'Alder Studio', settings: {} } }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
const plan = vi.hoisted(() => ({ has: false }));
vi.mock('@/contexts/launch-access', () => ({ useLaunch: () => ({ has: () => plan.has, waiting: () => false }) }));
vi.mock('@/components/layout/PageLayout', () => ({
  PageLayout: ({ children }: { children: ReactNode }) => <TooltipProvider>{children}</TooltipProvider>,
}));

const settings = {
  default_payment_terms: 14, default_currency: 'GBP', default_notes: 'Bank details on file', default_terms: 'Thank you',
  default_tax_rate: 0, stripe_connected: false, invoice_prefix: 'INV-', next_invoice_number: 1,
};
const paid = {
  id: 9, invoice_number: 'INV-00009', status: 'paid', currency: 'EUR', contact_id: 3, business_id: undefined,
  customer_name: 'Dana Reyes', customer_email: 'dana@example.com', issue_date: '2026-01-05', due_date: '2026-01-05',
  payment_terms: '0', notes: 'Two visits', terms_and_conditions: 'Paid on the day', discount_type: 'fixed', discount_value: 0,
  tax_rate: 8, total: 86.4, amount_paid: 86.4, amount_refunded: 0, amount_due: 0,
  items: [{ name: 'Tile the kitchen', description: '', quantity: 2, unit_price: 40, tax_rate: 0 }],
};
const visit = (path: string, client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 300_000 } } })) => render(
  <QueryClientProvider client={client}>
    <MemoryRouter initialEntries={[path]}><Routes>
      <Route path="/invoices/new" element={<InvoiceEditorPage />} />
      <Route path="/invoices/:id" element={<InvoiceEditorPage />} />
      <Route path="*" element={null} />
    </Routes></MemoryRouter>
  </QueryClientProvider>,
);
const daysApart = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86_400_000;

describe('InvoiceEditorPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    plan.has = false;
    api.bootstrap.mockResolvedValue({ contacts: [], businesses: [], settings, invoice: null, referencedBy: [] });
    api.createInvoice.mockResolvedValue({ id: 10 });
    api.updateInvoice.mockResolvedValue({ id: 9 });
  });

  it('starts a new invoice from the saved payment settings and sends the currency', async () => {
    visit('/invoices/new');
    expect(await screen.findByRole('combobox', { name: 'Currency' })).toHaveTextContent('GBP');
    expect(screen.getByDisplayValue('Bank details on file')).toBeInTheDocument();
    fireEvent.change(screen.getAllByPlaceholderText('Item name')[0], { target: { value: 'Survey' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create invoice' }));
    await waitFor(() => expect(api.createInvoice).toHaveBeenCalledTimes(1));
    const [input] = api.createInvoice.mock.calls[0];
    expect(input).toMatchObject({ currency: 'GBP', payment_terms: '14', notes: 'Bank details on file', terms_and_conditions: 'Thank you' });
    expect(daysApart(input.issue_date, input.due_date)).toBe(14);
  });

  it('duplicates an invoice as a new draft dated today, keeping its terms', async () => {
    api.getInvoice.mockResolvedValue(paid);
    visit('/invoices/new?copy=9');
    const create = await screen.findByRole('button', { name: 'Create invoice' });
    expect(create).toBeEnabled();
    expect(screen.queryByText('INV-00009')).toBeNull();
    fireEvent.click(create);
    await waitFor(() => expect(api.createInvoice).toHaveBeenCalledTimes(1));
    const [input] = api.createInvoice.mock.calls[0];
    expect(input).toMatchObject({
      currency: 'EUR', contact_id: 3, customer_name: 'Dana Reyes', tax_rate: 8, payment_terms: '0', notes: 'Two visits',
      items: [{ name: 'Tile the kitchen', quantity: 2, unit_price: 40 }],
    });
    expect(input.issue_date).not.toBe(paid.issue_date);
    expect(input.due_date).toBe(input.issue_date);
  });

  it('shows a paid invoice without offering changes the server would refuse', async () => {
    api.bootstrap.mockResolvedValue({ contacts: [], businesses: [], settings, invoice: paid, referencedBy: [] });
    visit('/invoices/9');
    expect(await screen.findByText('This invoice is paid, so it can no longer be changed.')).toBeInTheDocument();
    expect(screen.getAllByPlaceholderText('Item name')[0]).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Duplicate' })).toBeEnabled();
  });

  it('does not ask for money that was given back, and its sums add up', async () => {
    const part = { ...paid, currency: 'USD', status: 'partial', total: 86.4, amount_paid: 40, amount_refunded: 10, amount_due: 36.4 };
    api.bootstrap.mockResolvedValue({ contacts: [], businesses: [], settings, invoice: part, referencedBy: [] });
    const page = visit('/invoices/9');
    expect(await screen.findByText('-$50.00')).toBeInTheDocument();
    expect(screen.getByText('$10.00 of it was refunded. It isn’t owed again.')).toBeInTheDocument();
    expect(screen.getAllByText('$36.40')).toHaveLength(2);
    page.unmount();
    // Closed because everything went back, though some of it was never paid.
    api.bootstrap.mockResolvedValue({ contacts: [], businesses: [], settings, referencedBy: [],
      invoice: { ...part, status: 'refunded', amount_paid: 0, amount_refunded: 50, amount_due: 0 } });
    visit('/invoices/9');
    await screen.findByText('-$50.00');
    expect(screen.queryByText('$36.40')).toBeNull();
  });

  it('lets an overdue invoice change its due date and notes, and nothing else', async () => {
    const overdue = { ...paid, status: 'overdue', amount_paid: 0, amount_due: 86.4 };
    api.bootstrap.mockResolvedValue({ contacts: [], businesses: [], settings, invoice: overdue, referencedBy: [] });
    api.updateInvoice.mockImplementation(async (_id: number, changes: object) => ({ ...overdue, ...changes, status: 'sent' }));
    visit('/invoices/9');
    fireEvent.click(await screen.findByRole('button', { name: 'Change due date or notes' }));
    expect(screen.getAllByPlaceholderText('Item name')[0]).toBeDisabled();

    const dialog = within(screen.getByRole('dialog'));
    const save = dialog.getByRole('button', { name: 'Save changes' });
    expect(save).toBeDisabled();
    fireEvent.change(dialog.getByLabelText('Due date'), { target: { value: '2026-01-01' } });
    expect(screen.getByText('Choose a date on or after the issue date.')).toBeInTheDocument();
    expect(save).toBeDisabled();
    fireEvent.change(dialog.getByLabelText('Due date'), { target: { value: '2099-02-01' } });
    fireEvent.change(dialog.getByLabelText('Notes'), { target: { value: 'Agreed by phone' } });
    fireEvent.click(save);

    await waitFor(() => expect(api.updateInvoice).toHaveBeenCalledWith(9, { due_date: '2099-02-01', notes: 'Agreed by phone' }, 42));
    // It is a sent invoice again, so the whole form opens and has nothing to save.
    await waitFor(() => expect(screen.getAllByPlaceholderText('Item name')[0]).toBeEnabled());
    expect(screen.getByDisplayValue('Agreed by phone')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  });

  it.each([
    ['2026-01-05', false],
    ['2026-01-06', true],
  ])('is late by the date of the business, not of this device: on %s there %s', async (asOfDate, late) => {
    const opened = { ...paid, status: 'viewed', amount_paid: 0, amount_due: 86.4, as_of_date: asOfDate };
    api.bootstrap.mockResolvedValue({ contacts: [], businesses: [], settings, invoice: opened, referencedBy: [] });
    visit('/invoices/9');
    expect(await screen.findByText(late ? 'Overdue' : 'Viewed')).toBeInTheDocument();
    expect(screen.queryByText(late ? 'Viewed' : 'Overdue')).toBeNull();
  });

  it('clears a note for good when it is emptied', async () => {
    api.bootstrap.mockResolvedValue({ contacts: [], businesses: [], settings, invoice: { ...paid, status: 'draft', amount_paid: 0 }, referencedBy: [] });
    visit('/invoices/9');
    fireEvent.change(await screen.findByDisplayValue('Two visits'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(api.updateInvoice).toHaveBeenCalledWith(9, expect.objectContaining({ notes: '' }), 42));
  });

  describe('when its email came back', () => {
    const returned = (cause: string, more: object = {}) => ({
      ...paid, status: 'overdue', amount_paid: 0, amount_due: 86.4,
      email_return: { to: 'dana@example.com', addresses: ['dana@example.com'], cause, at: '2026-01-06T15:00:00Z', reached_customer: false, arrived_before: false, ...more },
    });
    const open = (invoice: object) => {
      plan.has = true;
      api.bootstrap.mockResolvedValue({ contacts: [], businesses: [], settings, invoice, referencedBy: [] });
      visit('/invoices/9');
    };

    it('says so on a late invoice and opens the send window with the address ready to change', async () => {
      open(returned('address'));
      expect(await screen.findByText(/The email to dana@example\.com came back on Jan 6\./)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Check address and resend' }));
      expect(await screen.findByLabelText('Send it to')).toHaveValue('dana@example.com');
      expect(screen.getByRole('button', { name: 'Resend invoice' })).toBeDisabled();
    });

    it('keeps the corrected address when the outcome of sending is not known', async () => {
      open(returned('address'));
      api.sendInvoice.mockRejectedValue(new Error('Email acceptance could not be verified'));
      fireEvent.click(await screen.findByRole('button', { name: 'Check address and resend' }));
      fireEvent.change(await screen.findByLabelText('Send it to'), { target: { value: 'dana.reyes@example.com' } });
      const saved = { ...returned('address'), customer_email: 'dana.reyes@example.com', email_return: undefined };
      api.bootstrap.mockResolvedValue({ contacts: [], businesses: [], settings, invoice: saved, referencedBy: [] });
      fireEvent.click(screen.getByRole('button', { name: 'Resend invoice' }));

      // The page takes over what was saved, so nothing written later brings the old address back.
      await waitFor(() => expect(screen.getByDisplayValue('dana.reyes@example.com')).toBeInTheDocument());
      expect(api.sendInvoice).toHaveBeenCalledWith(9, 42, expect.objectContaining({ customerEmail: 'dana.reyes@example.com' }), expect.any(String));
      expect(screen.queryByText(/came back/)).toBeNull();
      expect(screen.queryByDisplayValue('dana@example.com')).toBeNull();
    });

    it('opens with what is saved now, not with what it showed before', async () => {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 300_000 } } });
      api.bootstrap.mockResolvedValueOnce({ contacts: [], businesses: [], settings, invoice: returned('address'), referencedBy: [] });
      const first = visit('/invoices/9', client);
      expect(await screen.findByText(/came back on Jan 6/)).toBeInTheDocument();
      first.unmount();
      await waitFor(() => expect(client.getQueryCache().findAll({ queryKey: ['invoice-editor-bootstrap'] })).toHaveLength(0));
      const saved = { ...returned('address'), customer_email: 'dana.reyes@example.com', email_return: undefined };
      api.bootstrap.mockResolvedValue({ contacts: [], businesses: [], settings, invoice: saved, referencedBy: [] });
      visit('/invoices/9', client);
      expect(await screen.findByDisplayValue('dana.reyes@example.com')).toBeInTheDocument();
      expect(screen.queryByText(/came back/)).toBeNull();
    });

    it('offers the PDF for an address the mail service blocks', async () => {
      open(returned('blocked'));
      expect(await screen.findByText(/The mail service blocks that address\./)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Check address and resend' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Download PDF' })).toBeEnabled();
    });

    it('only mentions a copy that came back', async () => {
      open(returned('address', { addresses: ['books@example.com'], reached_customer: true }));
      expect(await screen.findByText('The copy to books@example.com came back on Jan 6.')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Check address and resend' })).toBeNull();
    });
  });

  // A converted estimate and a repeat invoice carry their tax on the lines, with no rate of their own.
  const lineTaxed = {
    ...paid, status: 'draft', currency: 'USD', amount_paid: 0, amount_due: 1180, tax_rate: 0, tax_amount: 100, subtotal: 1080, total: 1180,
    items: [
      { name: 'Deck repair', description: '', quantity: 1, unit_price: 1000, tax_rate: 10 },
      { name: 'Permit', description: '', quantity: 1, unit_price: 80, tax_rate: 0 },
    ],
  };
  const row = (label: string) => screen.getByText(label, { selector: 'span' }).parentElement;

  it('shows and keeps the tax on the lines when something else is edited', async () => {
    api.bootstrap.mockResolvedValue({ contacts: [], businesses: [], settings, invoice: lineTaxed, referencedBy: [] });
    visit('/invoices/9');
    expect(await screen.findByLabelText('Tax rate for Deck repair')).toHaveValue(10);
    expect(row('Tax')).toHaveTextContent('$100.00');
    expect(screen.getAllByText('$1,180.00').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Add tax' })).toBeNull();

    fireEvent.change(screen.getByDisplayValue('Two visits'), { target: { value: 'Side gate is open' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(api.updateInvoice).toHaveBeenCalledTimes(1));
    expect(api.updateInvoice.mock.calls[0][1]).toMatchObject({
      tax_rate: 0, items: [{ name: 'Deck repair', tax_rate: 10 }, { name: 'Permit', tax_rate: 0 }],
    });
  });

  it('keeps the tax on the lines when such an invoice is duplicated', async () => {
    api.getInvoice.mockResolvedValue(lineTaxed);
    visit('/invoices/new?copy=9');
    fireEvent.click(await screen.findByRole('button', { name: 'Create invoice' }));
    await waitFor(() => expect(api.createInvoice).toHaveBeenCalledTimes(1));
    expect(api.createInvoice.mock.calls[0][0]).toMatchObject({ tax_rate: 0, items: [{ tax_rate: 10 }, { tax_rate: 0 }] });
  });

  it('keeps the tax column while a rate is retyped', async () => {
    api.bootstrap.mockResolvedValue({ contacts: [], businesses: [], settings, invoice: lineTaxed, referencedBy: [] });
    visit('/invoices/9');
    fireEvent.change(await screen.findByLabelText('Tax rate for Deck repair'), { target: { value: '' } });
    expect(row('Tax')).toHaveTextContent('$0.00');
    fireEvent.change(screen.getByLabelText('Tax rate for Deck repair'), { target: { value: '8' } });
    expect(row('Tax')).toHaveTextContent('$80.00');
  });

  it("charges a product's own tax, as an estimate does", async () => {
    visit('/invoices/new');
    fireEvent.click(await screen.findByRole('button', { name: 'Product for line 1' }));
    expect(screen.getByLabelText('Tax rate for Sealant')).toHaveValue(6);
    fireEvent.click(screen.getByRole('button', { name: 'Create invoice' }));
    await waitFor(() => expect(api.createInvoice).toHaveBeenCalledTimes(1));
    expect(api.createInvoice.mock.calls[0][0]).toMatchObject({ tax_rate: 0, items: [{ name: 'Sealant', tax_rate: 6 }] });
  });

  it("never taxes twice: an invoice's own rate replaces the rates on its lines", async () => {
    const both = { ...lineTaxed, tax_rate: 5, tax_amount: 54, total: 1134, amount_due: 1134 };
    api.bootstrap.mockResolvedValue({ contacts: [], businesses: [], settings, invoice: both, referencedBy: [] });
    visit('/invoices/9');
    expect(await screen.findByLabelText('Tax rate')).toHaveValue(5);
    expect(screen.queryByLabelText('Tax rate for Deck repair')).toBeNull();
    expect(screen.getByText('$54.00')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Product for Permit' }));
    expect(screen.queryByLabelText('Tax rate for Sealant')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Remove tax' }));
    expect(screen.queryByText('$100.00')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(api.updateInvoice).toHaveBeenCalledTimes(1));
    expect(api.updateInvoice.mock.calls[0][1]).toMatchObject({ tax_rate: 0, items: [{ tax_rate: 0 }, { name: 'Sealant', tax_rate: 0 }] });
  });
});
