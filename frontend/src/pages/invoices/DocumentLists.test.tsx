import { TooltipProvider } from '@/components/ui/tooltip';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { EstimatesPage } from './EstimatesPage';
import { InvoicesPage } from './InvoicesPage';

const fixture = vi.hoisted(() => ({
    org: 1,
    has: false,
    toast: vi.fn(),
    overview: vi.fn(),
    page: vi.fn(),
    preview: vi.fn(),
    send: vi.fn(),
    remove: vi.fn(),
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: fixture.toast }) }));
vi.mock('@/hooks/useOrganization', () => ({
    useOrganization: () => ({ organizationId: fixture.org, organization: { name: 'Northside Plumbing' }, isLoading: false, error: null }),
}));
vi.mock('@/contexts/launch-access', () => ({ useLaunch: () => ({ has: () => fixture.has, waiting: () => false }) }));
vi.mock('@/hooks/useOnboardingTrigger', () => ({
    useOnboardingTrigger: () => ({}),
    useRouteOnboarding: () => ({ featureKey: 'invoices' }),
}));
vi.mock('@/components/layout/PageLayout', () => ({
    PageLayout: ({ children, headerTools }: { children: ReactNode; headerTools: { search: ReactNode } }) =>
        <main>{headerTools.search}{children}</main>,
}));
vi.mock('./components/SendInvoiceModal', () => ({
    SendInvoiceModal: ({ senderName, mode }: { senderName?: string; mode?: string }) => <p data-mode={mode}>Signed by {senderName}</p>,
}));
vi.mock('@/services/graphqlClient', () => ({ graphqlRequest: fixture.overview }));
vi.mock('@/services/invoicesApi', () => ({
    getInvoices: fixture.page, getInvoice: fixture.preview, deleteInvoice: fixture.remove,
}));
vi.mock('@/services/estimatesApi', () => ({ getEstimates: fixture.page, getEstimate: fixture.preview, sendEstimate: fixture.send }));

beforeEach(() => {
    fixture.org = 1;
    fixture.has = false;
    fixture.toast.mockClear();
    fixture.preview.mockReset().mockRejectedValue(new Error('Preview unavailable'));
    fixture.overview.mockReset().mockResolvedValue({ summary: [
        { status: 'draft', currency: 'USD', count: 1, amount: '125.00' },
        { status: 'draft', currency: 'EUR', count: 1, amount: '70.00' },
    ] });
    fixture.page.mockReset().mockImplementation(async ({ page }: { page: number }, org: number) => {
        const number = 'DOC-' + org + '-' + page;
        const row = {
            id: page, invoice_number: number, estimate_number: number, customer_name: 'Test',
            status: 'draft', amount_due: 10, amount_paid: 0, amount_refunded: 0, total: 10, currency: 'USD',
            due_date: '2026-12-31', valid_until: '2026-12-31', created_at: '2026-12-01',
        };
        return { invoices: [row], estimates: [row], pagination: { page, limit: 1, total: 2, totalPages: 2 } };
    });
});

it.each([
    { kind: 'invoice', Page: InvoicesPage },
    { kind: 'estimate', Page: EstimatesPage },
])('keeps $kind totals across pages and resets the preview and search on workspace change', async ({ kind, Page }) => {
    const client = new QueryClient();
    const view = () => <QueryClientProvider client={client}><MemoryRouter><TooltipProvider><Page /></TooltipProvider></MemoryRouter></QueryClientProvider>;
    const { rerender } = render(view());
    const pager = await screen.findByRole('navigation', { name: kind + 's pages' });
    expect(within(pager).getByRole('button', { name: 'Previous' })).toBeDisabled();
    fireEvent.click(within(pager).getByRole('button', { name: 'Next' }));
    await screen.findByText('DOC-1-2');
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    const totals = within(screen.getByRole('group', { name: 'Draft' }));
    expect(totals.getByLabelText('$125.00')).toBeInTheDocument();
    expect(totals.getByLabelText('€70.00')).toBeInTheDocument();
    expect(fixture.overview).toHaveBeenCalledTimes(1);
    const search = screen.getByPlaceholderText('Search ' + kind + 's...');
    fireEvent.change(search, { target: { value: 'Test' } });
    await screen.findByText('DOC-1-1');
    const toggle = screen.getByRole('button', { name: 'Expand ' + kind + ' preview DOC-1-1' });
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await screen.findByRole('alert');
    expect(fixture.preview).toHaveBeenCalledWith(1, 1);
    fixture.org = 2;
    rerender(view());
    await screen.findByText('DOC-2-1');
    expect(screen.getByPlaceholderText('Search ' + kind + 's...')).toHaveValue('');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(fixture.page).toHaveBeenLastCalledWith({ page: 1, status: 'all', search: undefined }, 2);
    expect(fixture.preview).toHaveBeenCalledTimes(1);
});

it.each([
    { kind: 'invoice', Page: InvoicesPage, label: '1d overdue' },
    { kind: 'estimate', Page: EstimatesPage, label: '1d expired' },
])('uses the server date for the $kind deadline', async ({ Page, label }) => {
    const row = {
        id: 4, invoice_number: 'INV-4', estimate_number: 'EST-4', status: 'sent', currency: 'USD',
        total: 25, amount_due: 25, amount_paid: 0, amount_refunded: 0, due_date: '2031-01-31', valid_until: '2031-01-31',
    };
    fixture.page.mockResolvedValue({
        invoices: [row], estimates: [row],
        pagination: { page: 1, limit: 20, total: 1, totalPages: 1, asOfDate: '2031-02-01' },
    });
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter>
        <TooltipProvider><Page /></TooltipProvider>
    </MemoryRouter></QueryClientProvider>);
    expect(await screen.findByText(label)).toBeInTheDocument();
});

it('treats an invoice checkout return as a refresh without asserting settlement', async () => {
    const original = window.location.href;
    try {
        window.history.replaceState({}, '', '/invoices?payment=success&invoice=27&view=all#activity');
        render(<QueryClientProvider client={new QueryClient()}><MemoryRouter>
            <TooltipProvider><InvoicesPage /></TooltipProvider>
        </MemoryRouter></QueryClientProvider>);
        await screen.findByText('DOC-1-1');
        expect(fixture.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Returned from checkout' }));
        expect(window.location.search + window.location.hash).toBe('?view=all#activity');
    } finally {
        window.history.replaceState({}, '', original);
    }
});

it('signs an invoice sent from the list with the workspace name', async () => {
    fixture.has = true;
    fixture.preview.mockResolvedValue({ ...outstanding, status: 'draft' });
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter>
        <TooltipProvider><InvoicesPage /></TooltipProvider>
    </MemoryRouter></QueryClientProvider>);
    await screen.findByText('DOC-1-1');
    await userEvent.click(screen.getByRole('button', { name: 'Invoice actions' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Send' }));
    expect(await screen.findByText('Signed by Northside Plumbing')).toBeInTheDocument();
});

it('calls an invoice late only while something is owed, and says what was given back', async () => {
    const row = {
        id: 4, invoice_number: 'INV-4', status: 'sent', currency: 'USD', total: 0, amount_due: 0, amount_paid: 0,
        amount_refunded: 0, due_date: '2031-01-31',
    };
    fixture.page.mockResolvedValue({
        invoices: [row,
            { ...row, id: 5, invoice_number: 'INV-5', status: 'paid', total: 1050, amount_paid: 800, amount_refunded: 250 },
            { ...row, id: 6, invoice_number: 'INV-6', status: 'partial', total: 1000, amount_paid: 400, amount_refunded: 100, amount_due: 500 }],
        pagination: { page: 1, limit: 20, total: 3, totalPages: 1, asOfDate: '2031-02-01' },
    });
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter>
        <TooltipProvider><InvoicesPage /></TooltipProvider>
    </MemoryRouter></QueryClientProvider>);
    expect(await screen.findByText('Balance: $500.00')).toBeInTheDocument();
    expect(screen.getAllByText('1d overdue')).toHaveLength(1);
    expect(screen.getByText('-$1,050.00')).toBeInTheDocument();
    expect(screen.getByText('$250.00 refunded')).toBeInTheDocument();
    expect(screen.getByText('-$500.00')).toBeInTheDocument();
    expect(screen.getByText('$100.00 refunded')).toBeInTheDocument();
});

const Address = () => { const { pathname, search } = useLocation(); return <output>{pathname + search}</output>; };
const outstanding = {
    id: 4, invoice_number: 'INV-4', estimate_number: 'EST-4', status: 'sent', currency: 'USD', updated_at: '2026-12-01',
    total: 25, amount_due: 25, amount_paid: 0, amount_refunded: 0, due_date: '2031-01-31', valid_until: '2031-01-31',
};
const openMenu = async (Page: typeof InvoicesPage, name: string, row: object = {}) => {
    fixture.has = true;
    fixture.page.mockResolvedValue({
        invoices: [{ ...outstanding, ...row }], estimates: [outstanding],
        pagination: { page: 1, limit: 20, total: 1, totalPages: 1, asOfDate: '2031-01-01' },
    });
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter>
        <TooltipProvider><Page /><Address /></TooltipProvider>
    </MemoryRouter></QueryClientProvider>);
    await userEvent.click(await screen.findByRole('button', { name }));
};

it('offers a reminder for an invoice that is out and still owed', async () => {
    fixture.preview.mockResolvedValue(outstanding);
    await openMenu(InvoicesPage, 'Invoice actions');
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Send Reminder' }));
    expect(await screen.findByText('Signed by Northside Plumbing')).toHaveAttribute('data-mode', 'reminder');
});

it.each([
    ['offers to delete an invoice that never had a payment', true],
    ['has no Delete on an invoice that ever had a payment', false],
])('%s', async (_what, deletable) => {
    fixture.preview.mockResolvedValue({ ...outstanding, items: [] });
    await openMenu(InvoicesPage, 'Invoice actions', { deletable });
    expect(await screen.findByRole('menuitem', { name: 'Download PDF' })).toBeInTheDocument();
    expect(screen.queryAllByRole('menuitem', { name: 'Delete' })).toHaveLength(Number(deletable));
    await userEvent.keyboard('{Escape}');
    await userEvent.click(screen.getByRole('button', { name: 'Expand invoice preview INV-4' }));
    expect(await screen.findByRole('button', { name: /Download/ })).toBeInTheDocument();
    expect(screen.queryAllByRole('button', { name: /Delete/ })).toHaveLength(Number(deletable));
});

it.each([
    ['INVOICE_HAS_PAYMENT', "INV-4 has a payment, so it can't be deleted."],
    ['INVOICE_CARD_PAGE_OPEN', 'Your customer may be paying INV-4 by card right now, so it can\'t be deleted yet. Try again in a few minutes.'],
])('says why an invoice stays when the server answers %s', async (reason, description) => {
    fixture.remove.mockReset().mockRejectedValue(Object.assign(new Error('No'), { reason }));
    await openMenu(InvoicesPage, 'Invoice actions', { deletable: true });
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    fixture.page.mockResolvedValue({
        invoices: [{ ...outstanding, deletable: false, status: 'paid', amount_paid: 25, amount_due: 0 }],
        pagination: { page: 1, limit: 20, total: 1, totalPages: 1, asOfDate: '2031-01-01' },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Delete Invoice' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(fixture.remove).toHaveBeenCalledExactlyOnceWith(4, 1);
    expect(fixture.toast).toHaveBeenCalledExactlyOnceWith({ title: 'Invoice not deleted', description, variant: 'destructive' });
    await userEvent.click(await screen.findByRole('button', { name: 'Invoice actions' }));
    expect(await screen.findByRole('menuitem', { name: 'Download PDF' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Delete' })).toBeNull();
});

it('keeps the window open when deleting an invoice simply failed', async () => {
    fixture.remove.mockReset().mockRejectedValue(new Error('No connection'));
    await openMenu(InvoicesPage, 'Invoice actions', { deletable: true });
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Delete Invoice' }));
    await waitFor(() => expect(fixture.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Error' })));
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
});

it('resends a sent estimate and duplicates it from its menu', async () => {
    fixture.send.mockResolvedValue(undefined);
    await openMenu(EstimatesPage, 'Estimate actions');
    fixture.preview.mockResolvedValue({ id: 4, estimate_number: 'DOC-4', status: 'sent', customer_name: 'Test', customer_email: 'test@example.com', currency: 'USD', total: 10, valid_until: '2026-12-31', as_of_date: '2026-12-26', updated_at: 'then' });
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Resend' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Resend estimate' }));
    await waitFor(() => expect(fixture.send).toHaveBeenCalledWith(4, 1, expect.any(String), undefined));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: 'Estimate actions' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Duplicate' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('/estimates/new?copy=4'));
});

const cameBack = {
    to: 'greg@example.com', addresses: ['greg@example.com'], cause: 'address', at: '2030-12-20T15:00:00Z',
    reached_customer: false, arrived_before: false,
};
const showReturned = async (over: object = {}, row: object = {}) => {
    fixture.has = true;
    const invoice = { ...outstanding, ...row, email_return: { ...cameBack, ...over } };
    fixture.preview.mockResolvedValue({ ...invoice, items: [] });
    fixture.page.mockResolvedValue({
        invoices: [invoice],
        pagination: { page: 1, limit: 20, total: 1, totalPages: 1, asOfDate: '2031-01-01' },
    });
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter>
        <TooltipProvider><InvoicesPage /></TooltipProvider>
    </MemoryRouter></QueryClientProvider>);
    await userEvent.click(await screen.findByRole('button', { name: 'Expand invoice preview INV-4' }));
};

it('says that an invoice email came back and opens the send window to correct it', async () => {
    await showReturned();
    expect(screen.getByText('Email came back')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /reminder/i })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /Check address and resend/ }));
    expect(await screen.findByText('Signed by Northside Plumbing')).toHaveAttribute('data-mode', 'resend');
});

it('leaves the PDF as the way out when the mail service blocks the address', async () => {
    await showReturned({ cause: 'blocked' });
    expect(screen.getByText('Email blocked')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /resend|reminder/i })).toBeNull();
    expect(screen.getByRole('button', { name: /Download/ })).toBeInTheDocument();
});

it.each([
    ['a copy came back', { reached_customer: true, addresses: ['books@example.com'] }, {}],
    ['the invoice is paid', {}, { status: 'paid', amount_due: 0, amount_paid: 25 }],
])('raises no alarm when %s', async (_when, over, row) => {
    await showReturned(over, row);
    expect(screen.queryByText('Email came back')).toBeNull();
    expect(screen.queryByRole('button', { name: /Check address/ })).toBeNull();
});
