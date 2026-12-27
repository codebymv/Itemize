import type { ReactNode } from 'react';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ReadOnlyArea } from '@/contexts/read-only-area';
import { PaymentsPage } from './PaymentsPage';

const api = vi.hoisted(() => ({ ledger: vi.fn(), mistake: vi.fn(), toast: vi.fn() }));
const who = vi.hoisted(() => ({ role: 'owner', isLapsed: false }));
vi.mock('@/services/invoicePaymentsApi', async (original) => ({
  ...await original<typeof import('@/services/invoicePaymentsApi')>(), getInvoicePaymentLedger: api.ledger, cancelRecordedPayment: api.mistake,
}));
const organization = vi.hoisted(() => ({ value: {} as object }));
vi.mock('@/hooks/useOrganization', () => ({ useOrganization: () => organization.value }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: api.toast }) }));
vi.mock('@/hooks/useOnboardingTrigger', () => ({ useRouteOnboarding: () => ({}) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuthState: () => ({ currentUser: { uid: '7' } }) }));
vi.mock('@/contexts/launch-access', () => ({ useLaunch: () => ({ has: () => true, waiting: () => false }) }));
vi.mock('@/components/payments/RevenueFlowChart', () => ({ RevenueFlowChart: () => null, RevenueFlowSeriesControls: () => null }));
vi.mock('@/components/layout/PageLayout', () => ({ PageLayout: ({ children }: { children: ReactNode }) => <main>{children}</main> }));

const check = {
  id: 1, organization_id: 42, invoice_id: 9, invoice_number: 'INV-1026', contact_name: 'Dana Reyes', amount: 900, currency: 'USD', payment_method: 'check',
  status: 'succeeded', refunded_amount: 0, refundable_amount: 0, paid_at: '2026-12-14T00:00:00.000Z', created_at: '2026-12-16T20:00:00Z',
};
const mistaken = { ...check, status: 'cancelled', cancelled_at: '2026-12-26T18:00:00Z', cancelled_by_name: 'Matteo Sample' };
const ledger = (payment: object) => ({
  payments: { nodes: [payment], pageInfo: { page: 1, pageSize: 50, total: 1, totalPages: 1, hasNextPage: false, hasPreviousPage: false } },
  overview: { period: 'all', endAt: '2026-12-26', timeZone: 'America/Phoenix', currencies: [] },
  revenueFlow: { period: 'all', endAt: '2026-12-26', timeZone: 'America/Phoenix', bucketUnit: 'day', currencies: [] },
});
const show = async (payment: object) => {
  api.ledger.mockResolvedValue(ledger(payment));
  render(<ReadOnlyArea.Provider value={who.role === 'viewer' ? true : who.isLapsed ? 'ended' : false}><MemoryRouter><TooltipProvider><PaymentsPage /></TooltipProvider></MemoryRouter></ReadOnlyArea.Provider>);
  await userEvent.click(await screen.findByRole('button', { name: 'Expand payment details' }));
};
const mistakes = () => screen.queryAllByRole('button', { name: /mistake/i });

// The year is only said when it is another one.
beforeAll(() => { vi.useFakeTimers({ now: new Date(2026, 11, 26, 12), toFake: ['Date'] }); });
afterAll(() => { vi.useRealTimers(); });
beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(who, { role: 'owner', isLapsed: false });
  organization.value = { organizationId: 42, organization: { name: 'Alder Studio', role: 'owner' }, error: null, isLoading: false };
  api.mistake.mockReset().mockResolvedValue(undefined);
});

describe('a card payment that is disputed at the bank', () => {
  const card = { ...check, payment_method: 'stripe', paid_at: '2026-12-14T18:00:00Z' };
  const dispute = { stage: 'dispute', amount: 900, currency: 'USD', text: 'The card payment of $900.00 is disputed.', opened_at: '2026-12-24T18:00:00Z', answer_by: '2027-01-08T18:00:00Z' };

  it('says so instead of "Succeeded", with the day Stripe wants an answer by', async () => {
    await show({ ...card, dispute });
    expect(screen.getAllByText('Disputed').length).toBeGreaterThan(0);
    expect(screen.queryByText('Succeeded')).toBeNull();
    expect(screen.getByText(/^Answer in Stripe by Jan 8, 2027/)).toBeInTheDocument();
    expect(screen.getByText('The card payment of $900.00 is disputed.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Answer/ })).toBeInTheDocument();
    cleanup();

    organization.value = { ...organization.value, organization: { name: 'Alder Studio', role: 'admin' } };
    await show({ ...card, dispute });
    expect(screen.queryByRole('button', { name: /^Answer/ })).toBeNull();
  });

  it('does not call it a refund when it was lost', async () => {
    await show({ ...card, status: 'refunded', refunded_amount: 900, refunded_at: '2026-12-24T18:00:00Z', dispute: { ...dispute, stage: 'lost', answer_by: undefined, closed_at: '2026-12-24T18:00:00Z' } });
    expect(screen.getAllByText('Dispute lost').length).toBeGreaterThan(0);
    expect(screen.getByText('-$900.00 went back')).toBeInTheDocument();
    expect(screen.getByText('Lost 2d ago')).toBeInTheDocument();
    expect(screen.queryByText(/refunded/i)).toBeNull();
  });
});

describe('a payment written down by hand', () => {
  it('has the day that was written down, and no made-up time', async () => {
    await show(check);
    expect(screen.getByText('Paid Dec 14, 2026')).toBeInTheDocument();
    expect(screen.getByText('Dec 14, 2026')).toBeInTheDocument();
    expect(screen.getByText('Received 12d ago')).toBeInTheDocument();
  });

  it('can be marked as entered by mistake, once, and then says who did it and when', async () => {
    await show(check);
    await userEvent.click(mistakes()[0]);
    const dialog = screen.getByRole('dialog', { name: 'Entered by mistake?' });
    expect(dialog).toHaveTextContent('Paid by check, $900.00, Dec 14');
    expect(dialog).toHaveTextContent('INV-1026 goes back to what it was without this payment');
    api.ledger.mockResolvedValue(ledger(mistaken));
    await userEvent.dblClick(within(dialog).getByRole('button', { name: 'Mark as a mistake' }));
    expect(await screen.findByText('Dec 26, 2026, by Matteo Sample')).toBeInTheDocument();
    expect(api.mistake).toHaveBeenCalledExactlyOnceWith(1, 42);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getAllByText('Entered by mistake').length).toBeGreaterThan(0);
    expect(screen.getByText('Marked today')).toBeInTheDocument();
    expect(screen.queryByText(/^Paid |Received|Cancelled/)).toBeNull();
    screen.getAllByText('$900.00').forEach((amount) => expect(amount).toHaveClass('line-through'));
    expect(mistakes()).toHaveLength(0);
  });

  it('says why when the server refuses, and shows the list as it is now', async () => {
    api.mistake.mockRejectedValue(Object.assign(new Error('This payment does not count, so there is nothing to take back'), { reason: 'PAYMENT_NOT_COUNTED' }));
    await show(check);
    await userEvent.click(mistakes()[0]);
    await userEvent.click(screen.getByRole('button', { name: 'Mark as a mistake' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({ description: 'This payment does not count, so there is nothing to take back.' }));
    expect(api.ledger).toHaveBeenCalledTimes(2);
  });

  it('has no invoice to go back when it was written down without one', async () => {
    await show({ ...check, invoice_id: undefined, invoice_number: undefined });
    await userEvent.click(mistakes()[0]);
    expect(screen.getByRole('dialog')).not.toHaveTextContent('goes back');
  });
});

it('lets a workspace whose plan ended take a payment back, and give card money back', async () => {
  Object.assign(who, { isLapsed: true });
  organization.value = { ...organization.value, organization: { name: 'Alder Studio', role: 'owner' } };
  await show(check);
  expect(mistakes()).toHaveLength(1);
  cleanup();
  await show({ ...check, payment_method: 'stripe', refundable_amount: 900 });
  await userEvent.click(screen.getByRole('button', { name: 'Payment actions' }));
  expect(await screen.findByRole('menuitem', { name: 'Refund payment' })).toBeInTheDocument();
});

it.each([
  ['a card payment, which can be refunded', { payment_method: 'stripe', refundable_amount: 900 }, {}],
  ['one that did not go through', { status: 'failed' }, {}],
  ['a viewer', {}, { role: 'viewer' }],
])('is not offered for %s', async (_what, payment, state) => {
  Object.assign(who, state);
  organization.value = { ...organization.value, organization: { name: 'Alder Studio', role: who.role } };
  await show({ ...check, ...payment });
  expect(mistakes()).toHaveLength(0);
  await userEvent.click(screen.getByRole('button', { name: 'Payment actions' }));
  expect(await screen.findByRole('menuitem', { name: 'View Invoice' })).toBeInTheDocument();
  expect(screen.queryByRole('menuitem', { name: /mistake/i })).toBeNull();
});
