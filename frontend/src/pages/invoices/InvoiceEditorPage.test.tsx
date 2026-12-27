import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ReadOnlyArea } from '@/contexts/read-only-area';
import { InvoiceEditorPage } from './InvoiceEditorPage';

const api = vi.hoisted(() => ({
  bootstrap: vi.fn(), getInvoice: vi.fn(), createInvoice: vi.fn(), updateInvoice: vi.fn(),
}));
const tools = vi.hoisted(() => ({ open: [] as string[] }));
vi.mock('@/services/salesDocumentEditorGraphql', () => ({ getInvoiceEditorBootstrapViaGraphql: api.bootstrap }));
vi.mock('@/services/invoicesApi', () => ({
  getInvoice: api.getInvoice, createInvoice: api.createInvoice, updateInvoice: api.updateInvoice,
  downloadInvoicePdf: vi.fn(), getProducts: vi.fn().mockResolvedValue([]),
  getPaymentSettings: vi.fn().mockResolvedValue({ stripe_connected: false }),
}));
vi.mock('./components/ProductCatalogPicker', () => ({
  ProductCatalogPicker: ({ label, onSelect }: { label: string; onSelect: (product: object) => void }) => (
    <button type="button" onClick={() => onSelect({ id: 5, name: 'Sealant', price: 50, tax_rate: 6 })}>{label}</button>
  ),
}));
vi.mock('@/hooks/useOrganization', () => ({ useOrganization: () => ({ organizationId: 42, organization: { name: 'Alder Studio', settings: {} } }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/contexts/launch-access', () => ({ useLaunch: () => ({ has: (tool: string) => tools.open.includes(tool), waiting: () => false }) }));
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
const visit = (path: string, client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 300_000 } } }), area: boolean | 'ended' = false) => render(
  <QueryClientProvider client={client}>
    <ReadOnlyArea.Provider value={area}><MemoryRouter initialEntries={[path]}><Routes>
      <Route path="/invoices/new" element={<InvoiceEditorPage />} />
      <Route path="/invoices/:id" element={<><InvoiceEditorPage /><Address /></>} />
      <Route path="*" element={null} />
    </Routes></MemoryRouter></ReadOnlyArea.Provider>
  </QueryClientProvider>,
);
function Address() {
  const { pathname, search } = useLocation();
  return search ? null : <output data-testid="address">{pathname}</output>;
}
const daysApart = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86_400_000;

describe('InvoiceEditorPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tools.open = [];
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

  it('changes a sent invoice and goes back to its own page, which shows what was saved', async () => {
    const sent = { ...paid, status: 'sent', due_date: '2099-01-05', amount_paid: 0, amount_due: 86.4 };
    api.bootstrap.mockResolvedValue({ contacts: [], businesses: [], settings, invoice: sent, referencedBy: [{ sourceType: 'note', sourceId: 1, title: 'Kitchen' }] });
    visit('/invoices/9?edit=1');
    fireEvent.change(await screen.findByDisplayValue('Two visits'), { target: { value: 'Agreed by phone' } });
    // Its own page has the state, the schedule and where it is mentioned.
    for (const words of ['Sent', 'INV-00009', 'Kitchen']) expect(screen.queryByText(words)).toBeNull();
    const reads = api.bootstrap.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByTestId('address')).toHaveTextContent(/^\/invoices\/9$/);
    expect(api.updateInvoice).toHaveBeenCalledWith(9, expect.objectContaining({ notes: 'Agreed by phone' }), 42);
    expect(api.bootstrap.mock.calls.length).toBe(reads + 1);
  });

  it('clears a note for good when it is emptied', async () => {
    api.bootstrap.mockResolvedValue({ contacts: [], businesses: [], settings, invoice: { ...paid, status: 'draft', amount_paid: 0 }, referencedBy: [] });
    visit('/invoices/9');
    fireEvent.change(await screen.findByDisplayValue('Two visits'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(api.updateInvoice).toHaveBeenCalledWith(9, expect.objectContaining({ notes: '' }), 42));
  });

  it.each([['while the plan runs', false], ['after it has ended', 'ended'], ['to a viewer', true]] as const)('offers a logo and a line, a discount and tax only where they can be changed: %s', async (_when, area) => {
    tools.open = ['branding'];
    api.bootstrap.mockResolvedValue({ contacts: [], businesses: [], settings, invoice: { ...paid, status: 'draft', amount_paid: 0 }, referencedBy: [] });
    visit('/invoices/9', undefined, area);
    await screen.findByDisplayValue('Two visits');
    expect(screen.queryAllByRole('link', { name: 'Add logo' })).toHaveLength(area ? 0 : 1);
    for (const name of ['Add an item', 'Add a discount', 'Remove tax', 'Cancel']) expect(screen.queryAllByRole('button', { name })).toHaveLength(area ? 0 : 1);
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
