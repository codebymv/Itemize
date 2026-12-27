import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { InvoicesPage } from './InvoicesPage';

// The windows themselves are real here. Only the server is replaced, so its answers can come late.
const fixture = vi.hoisted(() => ({ toast: vi.fn(), page: vi.fn(), one: vi.fn(), send: vi.fn() }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: fixture.toast }) }));
vi.mock('@/hooks/useOrganization', () => ({
    useOrganization: () => ({ organizationId: 1, organization: { name: 'Northside Plumbing' }, isLoading: false, error: null }),
}));
vi.mock('@/contexts/SubscriptionContext', () => ({ useSubscriptionState: () => ({ isLapsed: false }), useOnPaidPlan: () => true }));
vi.mock('@/contexts/launch-access', () => ({ useLaunch: () => ({ has: (area: string) => area !== 'connect', waiting: () => false }) }));
vi.mock('@/hooks/useOnboardingTrigger', () => ({ useOnboardingTrigger: () => ({}) }));
vi.mock('@/components/layout/PageLayout', () => ({ PageLayout: ({ children }: { children: ReactNode }) => <main>{children}</main> }));
vi.mock('./components/InvoiceDeliveryStatus', async () => {
    const { useEffect } = await import('react');
    return { InvoiceDeliveryStatus: ({ onBlocked }: { onBlocked: (blocked: boolean) => void }) => {
        useEffect(() => onBlocked(false), [onBlocked]);
        return null;
    } };
});
vi.mock('./hooks/usePaymentLinkAvailability', () => ({
    usePaymentLinkAvailability: () => ({ paymentLinksAvailable: false, checkingPaymentLinks: false, paymentLinkCheckFailed: false }),
}));
vi.mock('@/services/graphqlClient', () => ({ graphqlRequest: vi.fn().mockResolvedValue({ summary: [] }) }));
vi.mock('@/services/invoicesApi', () => ({ getInvoices: fixture.page, getInvoice: fixture.one, sendInvoice: fixture.send }));

const invoice = (id: number, customer: string, email: string, currency: string, status = 'sent') => ({
    id, invoice_number: `INV-${id}`, customer_name: customer, customer_email: email, currency, status,
    total: id, subtotal: id, amount_due: id, amount_paid: 0, tax_amount: 0, discount_amount: 0, items: [],
    issue_date: '2026-12-01', due_date: '2031-01-31', created_at: '2026-12-01', updated_at: '2026-12-01',
});
const tom = invoice(23, 'Tom Becker', 'tom@example.com', 'EUR');
const will = invoice(22, 'Will Archer', 'will@example.com', 'USD');

/** Every request for one invoice, answered when the test says so. */
let answers: { id: number; answer: (value: unknown) => Promise<void>; fail: () => Promise<void> }[];
const answerTo = (id: number) => answers.filter((request) => request.id === id).at(-1)!;

const show = async (rows = [tom, will]) => {
    fixture.page.mockResolvedValue({ invoices: rows, pagination: { page: 1, limit: 20, total: 2, totalPages: 1, asOfDate: '2026-12-25' } });
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><TooltipProvider><InvoicesPage /></TooltipProvider></MemoryRouter></QueryClientProvider>);
    await screen.findByText('INV-23');
};
const choose = async (row: number, action: string) => {
    await userEvent.click(screen.getAllByRole('button', { name: 'Invoice actions' })[row]);
    await userEvent.click(await screen.findByRole('menuitem', { name: action }));
};

beforeEach(() => {
    answers = [];
    fixture.toast.mockReset();
    fixture.send.mockReset().mockResolvedValue({ emailSent: true });
    fixture.one.mockReset().mockImplementation((id: number) => new Promise((resolve, reject) => {
        answers.push({
            id,
            answer: (value) => act(async () => { resolve(value); }),
            fail: () => act(async () => { reject(new Error('No connection')); }),
        });
    }));
});

describe('a window opened from the invoice list', () => {
    it('keeps to its own customer when an earlier answer arrives late', async () => {
        await show();
        await choose(0, 'Resend');
        await choose(1, 'Resend');
        await answerTo(22).answer(will);
        const dialog = await screen.findByRole('dialog', { name: 'Resend invoice INV-22' });
        const message = within(dialog).getByLabelText('Message');
        await userEvent.type(message, ' See you Friday.');

        await answerTo(23).answer(tom);

        expect(dialog).toHaveAccessibleDescription('$22.00 to Will Archer at will@example.com');
        expect(dialog).not.toHaveTextContent(/tom|INV-23/i);
        expect((message as HTMLTextAreaElement).value).toMatch(/^Hi Will Archer,/);
        expect((message as HTMLTextAreaElement).value).toContain('See you Friday.');
        await userEvent.click(within(dialog).getByRole('button', { name: 'Resend invoice' }));
        expect(fixture.send).toHaveBeenCalledWith(22, 1, expect.objectContaining({ message: expect.stringMatching(/^Hi Will Archer,/) }), expect.any(String));
    });

    it('never opens with what the window before it held', async () => {
        await show();
        await choose(0, 'Resend');
        await choose(1, 'Resend');
        await answerTo(22).answer(will);
        await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Not yet' }));
        await answerTo(23).answer(tom);
        expect(screen.queryByRole('dialog')).toBeNull();

        await choose(1, 'Resend');
        expect(screen.queryByText('tom@example.com')).toBeNull();
        await answerTo(22).answer(will);
        expect(await screen.findByRole('dialog')).toHaveAccessibleDescription('$22.00 to Will Archer at will@example.com');
    });

    it('says that an invoice could not be loaded instead of that its customer has no email', async () => {
        await show();
        await choose(1, 'Resend');
        await answerTo(22).fail();
        expect(fixture.toast).toHaveBeenCalledWith(expect.objectContaining({ description: 'Failed to load invoice' }));
        expect(screen.queryByText(/has no email address/)).toBeNull();
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('shows the corrected address as saved when the outcome of sending is not known', async () => {
        const emailReturn = { to: will.customer_email, addresses: [will.customer_email], cause: 'address', at: '2026-12-20T15:00:00Z', reached_customer: false, arrived_before: false };
        await show();
        await choose(1, 'Resend');
        await answerTo(22).answer({ ...will, email_return: emailReturn });
        const to = await screen.findByLabelText('Send it to');
        await userEvent.clear(to);
        await userEvent.type(to, 'w.archer@example.com');
        fixture.send.mockRejectedValue(new Error('Email acceptance could not be verified'));
        await userEvent.click(screen.getByRole('button', { name: 'Resend invoice' }));
        expect(fixture.send).toHaveBeenCalledWith(22, 1, expect.objectContaining({ customerEmail: 'w.archer@example.com' }), expect.any(String));

        await answerTo(22).answer({ ...will, customer_email: 'w.archer@example.com' });
        expect(screen.getByRole('dialog')).toHaveAccessibleDescription('$22.00 to Will Archer at w.archer@example.com');
        expect(screen.queryByLabelText('Send it to')).toBeNull();
    });

    it('records a payment under the name of the customer who was chosen', async () => {
        await show();
        await choose(0, 'Resend');
        await choose(1, 'Record Payment');
        // The row knows enough, so this window waits for nothing. The one asked for before it stays away.
        const dialog = await screen.findByRole('dialog', { name: 'Record payment' });
        await answerTo(23).answer(tom);
        expect(screen.getAllByRole('dialog')).toHaveLength(1);
        expect(dialog).toHaveAccessibleDescription('INV-22 · Will Archer');
        expect(dialog).not.toHaveTextContent('€');
    });

    it('names a recurring schedule after the customer who was chosen', async () => {
        await show();
        await choose(0, 'Make Recurring');
        await choose(1, 'Make Recurring');
        await answerTo(22).answer(will);
        const dialog = await screen.findByRole('dialog');
        await answerTo(23).answer(tom);
        expect(within(dialog).getByDisplayValue('Will Archer')).toBeInTheDocument();
        expect(dialog).not.toHaveTextContent('€');
    });

    it('keeps a due date being changed on the invoice that was chosen', async () => {
        await show([{ ...tom, status: 'overdue' }, { ...will, status: 'overdue' }]);
        await choose(0, 'Change due date or notes');
        await choose(1, 'Change due date or notes');
        await answerTo(22).answer(will);
        const dialog = await screen.findByRole('dialog');
        await answerTo(23).answer(tom);
        await waitFor(() => expect(dialog).toHaveTextContent('INV-22'));
        expect(dialog).not.toHaveTextContent('INV-23');
    });
});
