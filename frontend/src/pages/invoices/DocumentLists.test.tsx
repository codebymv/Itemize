import { TooltipProvider } from '@/components/ui/tooltip';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { EstimatesPage } from './EstimatesPage';
import { InvoicesPage } from './InvoicesPage';

const fixture = vi.hoisted(() => ({
    org: 1,
    overview: vi.fn(),
    page: vi.fn(),
    preview: vi.fn(),
}));
vi.mock('@/hooks/useOrganization', () => ({
    useOrganization: () => ({ organizationId: fixture.org, isLoading: false, error: null }),
}));
vi.mock('@/contexts/launch-access', () => ({ useLaunch: () => ({ has: () => false }) }));
vi.mock('@/hooks/useOnboardingTrigger', () => ({
    useOnboardingTrigger: () => ({}),
    useRouteOnboarding: () => ({ featureKey: 'invoices' }),
}));
vi.mock('@/components/layout/PageLayout', () => ({
    PageLayout: ({ children, headerTools }: { children: ReactNode; headerTools: { search: ReactNode } }) =>
        <main>{headerTools.search}{children}</main>,
}));
vi.mock('@/services/graphqlClient', () => ({ graphqlRequest: fixture.overview }));
vi.mock('@/services/invoicesApi', () => ({ getInvoices: fixture.page, getInvoice: fixture.preview }));
vi.mock('@/services/estimatesApi', () => ({ getEstimates: fixture.page, getEstimate: fixture.preview }));

beforeEach(() => {
    fixture.org = 1;
    fixture.preview.mockReset().mockRejectedValue(new Error('Preview unavailable'));
    fixture.overview.mockReset().mockResolvedValue({ summary: [
        { status: 'draft', currency: 'USD', count: 1, amount: '125.00' },
        { status: 'draft', currency: 'EUR', count: 1, amount: '70.00' },
    ] });
    fixture.page.mockReset().mockImplementation(async ({ page }: { page: number }, org: number) => {
        const number = 'DOC-' + org + '-' + page;
        const row = {
            id: page, invoice_number: number, estimate_number: number, customer_name: 'Test',
            status: 'draft', amount_due: 10, amount_paid: 0, total: 10, currency: 'USD',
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
