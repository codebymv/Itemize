import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ReadOnlyArea } from '@/contexts/read-only-area';
import { InvoicePage } from './InvoicePage';

const api = vi.hoisted(() => ({ bootstrap: vi.fn(), get: vi.fn(), update: vi.fn(), send: vi.fn(), pay: vi.fn(), cancel: vi.fn(), reopen: vi.fn(), remove: vi.fn(), mistake: vi.fn(), pdf: vi.fn(), schedule: vi.fn(), toast: vi.fn() }));
const who = vi.hoisted(() => ({ role: 'owner', isLapsed: false, tools: [] as string[] }));
vi.mock('@/services/salesDocumentEditorGraphql', () => ({ getInvoiceEditorBootstrapViaGraphql: api.bootstrap }));
vi.mock('@/services/invoicesApi', () => ({
  getInvoice: api.get, updateInvoice: api.update, sendInvoice: api.send, recordPayment: api.pay, downloadInvoicePdf: api.pdf,
  cancelInvoice: api.cancel, reopenInvoice: api.reopen, deleteInvoice: api.remove,
  createInvoice: vi.fn(), createRecurringTemplateFromInvoice: vi.fn(), getProducts: vi.fn().mockResolvedValue([]), getPaymentSettings: vi.fn().mockResolvedValue({}),
}));
vi.mock('@/services/invoicePaymentsApi', () => ({ cancelRecordedPayment: api.mistake }));
vi.mock('@/services/recurringInvoicesApi', () => ({ getRecurringInvoice: api.schedule, pauseRecurringInvoice: vi.fn(), resumeRecurringInvoice: vi.fn() }));
vi.mock('./components/InvoiceDeliveryStatus', async () => {
  const { useEffect } = await import('react');
  return { InvoiceDeliveryStatus: ({ onBlocked }: { onBlocked: (value: boolean) => void }) => { useEffect(() => onBlocked(false), [onBlocked]); return null; } };
});
vi.mock('@/hooks/useOrganization', () => ({ useOrganization: () => ({ organizationId: 42, organization: { name: 'Alder Studio', role: who.role, settings: {} } }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: api.toast }) }));
vi.mock('@/contexts/SubscriptionContext', () => ({ useSubscriptionState: () => ({ isLapsed: who.isLapsed }), useOnPaidPlan: () => true }));
vi.mock('@/contexts/launch-access', () => ({ useLaunch: () => ({ has: (tool: string) => who.tools.includes(tool), waiting: () => false }) }));
vi.mock('@/components/layout/PageLayout', () => ({
  PageLayout: ({ children, headerTools }: { children: ReactNode; headerTools?: { primaryAction?: ReactNode; secondaryAction?: ReactNode; status?: ReactNode } }) => (
    <TooltipProvider><header>{headerTools?.status}{headerTools?.secondaryAction}{headerTools?.primaryAction}</header><main>{children}</main></TooltipProvider>
  ),
}));

const payment = (id: number, amount: number, more: object = {}) => ({
  id, amount, payment_method: 'check', status: 'succeeded', refund_amount: 0, paid_at: '2026-12-14', created_at: '2026-12-14T18:00:00Z', ...more,
});
const late = {
  id: 9, invoice_number: 'INV-1026', status: 'overdue', currency: 'USD', contact_id: 3, customer_name: 'Dana Reyes', customer_email: 'dana@example.com', customer_phone: '(520) 555-0142',
  issue_date: '2026-12-05', due_date: '2026-12-15', as_of_date: '2026-12-25', sent_at: '2026-12-05T17:00:00Z', email_times: { last_sent_at: '2026-12-05T17:00:00Z', opened_at: '2026-12-06T17:00:00Z' },
  notes: 'Side gate is open', discount_type: 'fixed', discount_value: 0, tax_rate: 0, subtotal: 1960, tax_amount: 0, discount_amount: 0,
  total: 1960, amount_paid: 900, amount_refunded: 0, amount_due: 1060, payments: [payment(1, 900)],
  items: [{ name: 'Tile the kitchen', description: '', quantity: 1, unit_price: 1960, tax_rate: 0 }],
};
const sent = { ...late, status: 'sent', due_date: '2027-01-15', amount_paid: 0, amount_due: 1960, payments: [] };
const settled = { ...late, status: 'paid', amount_paid: 1960, amount_due: 0, paid_at: '2026-12-20T18:00:00Z', payments: [payment(1, 900), payment(2, 1060, { payment_method: 'stripe', paid_at: '2026-12-20T18:00:00Z' })] };
const EVERYTHING = ['invoiceDelivery', 'manualPayments', 'recurring', 'signatures'];

// The year is only said when it is another one.
beforeAll(() => { vi.useFakeTimers({ now: new Date(2026, 11, 26, 12), toFake: ['Date'] }); });
afterAll(() => { vi.useRealTimers(); });

let saved: object;
function Address() {
  const { pathname, search } = useLocation();
  return <div data-testid="address">{pathname + search}</div>;
}
const visit = (path = '/invoices/9') => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <ReadOnlyArea.Provider value={who.role === 'viewer' ? true : who.isLapsed ? 'ended' : false}><MemoryRouter initialEntries={[path]}><Routes><Route path="/invoices/:id" element={<InvoicePage />} /><Route path="*" element={null} /></Routes><Address /></MemoryRouter></ReadOnlyArea.Provider>
  </QueryClientProvider>,
);
const record = () => screen.findByRole('region', { name: 'What was paid' }, { timeout: 5_000 });
const show = async (invoice: object) => {
  saved = invoice;
  const page = visit();
  await record();
  return page;
};
const lines = () => within(screen.getByRole('region', { name: 'What was paid' })).getAllByRole('listitem')
  .map((line) => line.textContent!.replace(/\u2002/g, ' ').replace('Entered by mistake?', ''));
const owed = () => screen.getByRole('region', { name: 'What was paid' }).querySelector(':scope > p')?.textContent;
const named = (name: string) => screen.queryByRole('button', { name });
const buttons = () => within(screen.getByRole('main')).getAllByRole('button').map((button) => button.textContent).filter((label) => label !== 'Entered by mistake?');
const menu = async () => {
  await userEvent.click(screen.getByRole('button', { name: 'Invoice actions' }));
  const items = (await screen.findAllByRole('menuitem')).map((item) => item.textContent);
  await userEvent.keyboard('{Escape}');
  return items;
};
/** What the page says besides the paper. */
const page = () => document.querySelector('main h2')!.parentElement!.textContent;

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(who, { role: 'owner', isLapsed: false, tools: EVERYTHING });
  api.bootstrap.mockImplementation(async () => ({ contacts: [], businesses: [], settings: {}, invoice: saved, referencedBy: [] }));
  api.send.mockResolvedValue({ emailSent: true });
  api.pay.mockResolvedValue({});
  api.pdf.mockResolvedValue(undefined);
  [api.cancel, api.reopen, api.remove, api.mistake].forEach((request) => request.mockReset().mockResolvedValue({ success: true, amount_due: 1060 }));
});

describe('a card payment that is disputed at the bank', () => {
  const story = 'The cardholder says they didn’t get what they paid for, and asked their bank for the money back. Stripe holds it until the bank decides.';
  const deadline = 'Answer in Stripe by January 8 at 11:59 PM, or the money goes back to the cardholder.';
  const dispute = (more: object = {}) => ({ stage: 'dispute', amount: 1060, currency: 'USD', story, deadline, opened_at: '2026-12-24T18:00:00Z', answer_by: '2027-01-09T06:59:00Z', ...more });
  const withDispute = (more?: object, of: object = {}) => ({
    ...settled, payments: [payment(1, 900), payment(2, 1060, { payment_method: 'stripe', paid_at: '2026-12-20T18:00:00Z', dispute: dispute(more), ...of })],
  });

  it('says so on its invoice, and leads the owner to Stripe while there is something to answer', async () => {
    const opened = vi.spyOn(window, 'open').mockReturnValue(null);
    const first = await show(withDispute());
    expect(screen.getByRole('status')).toHaveTextContent(new RegExp(`^${deadline}$`));
    expect(screen.getByRole('status')).toHaveClass('text-destructive');
    expect(screen.getByText(story)).not.toHaveClass('text-destructive');
    // The day it was paid stays in the account below, and "paid" is nowhere beside "disputed".
    expect(page()).toContain(`$1,960.00$1,060.00 of it disputed${story}${deadline}`);
    expect(page()).not.toMatch(/paid Dec 20|Paid in full/);
    expect(lines()[2]).toBe('Paid online Dec 20−$1,060.00');
    expect(buttons()).toEqual(['Answer in Stripe']);
    expect(await menu()).toContain('Download PDF');
    await userEvent.click(named('Answer in Stripe')!);
    expect(opened).toHaveBeenCalledExactlyOnceWith('https://dashboard.stripe.com/disputes', '_blank', 'noopener,noreferrer');
    opened.mockRestore();
    first.unmount();

    const answered = await show(withDispute({ answer_by: undefined, deadline: undefined }));
    expect(screen.queryByRole('status')).toBeNull();
    expect(page()).toContain(`of it disputed${story}`);
    expect(buttons()).toEqual(['Download PDF']);
    answered.unmount();

    who.role = 'admin';
    await show(withDispute());
    expect(screen.getByRole('status')).toHaveTextContent(deadline);
    expect(buttons()).toEqual(['Download PDF']);
  });

  it('says "disputed" alone when it is about the whole invoice, and "paid" as long as a bank only asks', async () => {
    const whole = { payments: [payment(2, 1960, { payment_method: 'stripe', paid_at: '2026-12-20T18:00:00Z', dispute: dispute({ amount: 1960 }) })] };
    const all = await show({ ...settled, ...whole });
    expect(page()).toContain(`$1,960.00disputed${story}`);
    all.unmount();

    const asks = 'The cardholder’s bank asks about the card payment of $1,060.00. The money is still yours.';
    await show(withDispute({ stage: 'inquiry', story: asks, deadline: 'Answer in Stripe by January 8 at 11:59 PM, or it can become a dispute.' }));
    expect(page()).toContain(`$1,960.00paid Dec 20${asks}`);
    expect(owed()).toBe('Paid in full$0.00');
    expect(screen.getByRole('status')).toHaveTextContent('or it can become a dispute.');
  });

  it('names the disputed payment while the rest of the invoice is still owed', async () => {
    await show({ ...withDispute(), status: 'partial', total: 2960, amount_paid: 1960, amount_due: 1000 });
    expect(page()).toContain('$1,000.00owed');
    expect(page()).toContain(`The card payment of $1,060.00 is disputed. ${story}`);
  });

  it('tells what a dispute took apart from what was refunded, and asks for neither again', async () => {
    const lost = { stage: 'lost', closed_at: '2026-12-25T18:00:00Z', answer_by: undefined };
    const both = await show({
      ...withDispute({ ...lost, amount: 1000 }, { refund_amount: 1060, refunded_at: '2026-12-25T18:00:00Z', status: 'refunded' }), amount_paid: 900, amount_refunded: 1060,
    });
    expect(screen.queryByRole('status')).toBeNull();
    expect(lines()[2]).toBe('Paid online Dec 20$60.00 of it refunded. It isn’t owed again.$1,000.00 of it went back to the cardholder after a dispute Dec 25. It isn’t owed again.−$1,060.00');
    expect(owed()).toBe('Paid in full$0.00');
    both.unmount();

    const all = await show({
      ...withDispute(lost, { refund_amount: 1060, refunded_at: '2026-12-25T18:00:00Z', status: 'refunded' }), status: 'refunded', total: 1100, amount_paid: 0, amount_refunded: 1060,
      payments: [payment(2, 1060, { payment_method: 'stripe', paid_at: '2026-12-20T18:00:00Z', refund_amount: 1060, status: 'refunded', dispute: dispute(lost) })],
    });
    expect(page()).toContain('$1,100.00went back after a dispute');
    expect(lines().slice(1)).toEqual([
      'Paid online Dec 20All of it went back to the cardholder after a dispute Dec 25. It isn’t owed again.−$1,060.00',
      'Not asked for after the dispute−$40.00',
    ]);
    all.unmount();

    await show(withDispute({ stage: 'won', closed_at: '2026-12-25T18:00:00Z', answer_by: undefined }));
    expect(lines()[2]).toBe('Paid online Dec 20Disputed at the bank, and decided for you Dec 25.−$1,060.00');
  });
});

describe('an invoice the customer has', () => {
  it('reads as a record: who, what is owed, how late, and what was paid', async () => {
    await show(late);
    expect(screen.getByRole('heading', { name: 'Dana Reyes' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Dana Reyes' })).toHaveAttribute('href', '/contacts/3');
    expect(screen.getByRole('link', { name: '(520) 555-0142' })).toHaveAttribute('href', 'tel:5205550142');
    expect(page()).toContain('$1,060.00owed, 10 days late');
    expect(page()).toContain('Sent Dec 5, email opened Dec 6');
    expect(lines()).toEqual(['Invoiced on INV-1026 Dec 5$1,960.00', 'Paid by check Dec 14−$900.00']);
    expect(owed()).toBe('Still owed$1,060.00');
    expect(buttons()).toEqual(['Record payment', 'Send reminder', 'Change due date or notes']);
    expect(await menu()).toEqual(['Download PDF', 'Duplicate', 'Make Recurring', 'Resend Invoice', 'Send for Signature', 'Cancel invoice']);
    // No form, and no badge that repeats the words.
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByText('Overdue')).toBeNull();
  });

  it.each([
    ['sent', sent, '$1,960.00owed by Jan 15', ['Record payment', 'Send reminder', 'Change this invoice']],
    ['opened', { ...sent, status: 'viewed' }, '$1,960.00owed by Jan 15', ['Record payment', 'Send reminder']],
    ['late by the business\'s own clock, though nothing marked it yet', { ...late, status: 'viewed', as_of_date: '2026-12-16' }, 'owed, 1 day late', ['Record payment', 'Send reminder', 'Change due date or notes']],
    ['not late yet by that clock', { ...late, status: 'partial', as_of_date: '2026-12-15' }, 'owed by Dec 15', ['Record payment', 'Send reminder']],
    ['paid', settled, '$1,960.00paid Dec 20', ['Download PDF']],
    ['cancelled', { ...sent, status: 'cancelled', cancelled_at: '2026-12-24T18:00:00Z' }, '$1,960.00cancelled Dec 24', ['Download PDF', 'Open again']],
    ['cancelled before the day was kept', { ...sent, status: 'cancelled' }, '$1,960.00cancelled', ['Download PDF', 'Open again']],
    ['for nothing', { ...sent, total: 0, amount_due: 0, items: [] }, '$0.00nothing owed', ['Download PDF', 'Change this invoice']],
  ])('says what it is and offers what helps when it is %s', async (_state, invoice, words, offered) => {
    await show(invoice);
    expect(page()).toContain(words);
    expect(buttons()).toEqual(offered);
  });

  it.each([
    ['its last payment, not of the evening it was typed in', { ...settled, paid_at: '2026-12-26T19:00:00Z' }, 'paid Dec 20', 'Paid online Dec 20−$1,060.00'],
    ['the only thing known, when no payment is on record', { ...settled, payments: [] }, 'paid Dec 20', 'Paid, no payment on record−$1,960.00'],
  ])('was paid on the day of %s', async (_day, invoice, words, line) => {
    await show(invoice);
    expect(page()).toContain(words);
    expect(lines().at(-1)).toBe(line);
  });

  it('writes down a payment, and shows what is left', async () => {
    await show(late);
    await userEvent.click(named('Record payment')!);
    saved = settled;
    await userEvent.dblClick(screen.getByRole('button', { name: 'Record $1,060.00' }));
    await waitFor(() => expect(page()).toContain('paid Dec 20'));
    expect(api.pay).toHaveBeenCalledTimes(1);
    expect(api.pay).toHaveBeenCalledWith(9, expect.objectContaining({ amount: 1060 }), 42, expect.any(String));
    expect(owed()).toBe('Paid in full$0.00');
    expect(named('Record payment')).toBeNull();
  });

  it('sends a reminder and stays on the invoice', async () => {
    await show(late);
    await userEvent.click(named('Send reminder')!);
    saved = { ...late, email_times: { last_sent_at: '2026-12-25T17:00:00Z', opened_at: '2026-12-06T17:00:00Z' } };
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Send reminder' }));
    await waitFor(() => expect(page()).toContain('Sent Dec 5, email opened Dec 6, emailed again Dec 25'));
    expect(api.send).toHaveBeenCalledWith(9, 42, expect.objectContaining({ resend: true }), expect.any(String));
    expect(screen.getByTestId('address')).toHaveTextContent('/invoices/9');
  });

  it('gives a late one another due date and other notes, and nothing else', async () => {
    api.update.mockImplementation(async (_id: number, changes: object) => { saved = { ...late, ...changes, status: 'partial' }; return saved; });
    await show(late);
    await userEvent.click(named('Change due date or notes')!);
    const dialog = within(screen.getByRole('dialog'));
    const save = dialog.getByRole('button', { name: 'Save changes' });
    expect(save).toBeDisabled();
    fireEvent.change(dialog.getByLabelText('Due date'), { target: { value: '2026-01-01' } });
    expect(screen.getByText('Choose a date on or after the issue date.')).toBeInTheDocument();
    expect(save).toBeDisabled();
    fireEvent.change(dialog.getByLabelText('Due date'), { target: { value: '2027-01-15' } });
    fireEvent.change(dialog.getByLabelText('Notes'), { target: { value: 'Agreed by phone' } });
    fireEvent.click(save);
    await waitFor(() => expect(page()).toContain('owed by Jan 15'));
    expect(api.update).toHaveBeenCalledWith(9, { due_date: '2027-01-15', notes: 'Agreed by phone' }, 42);
    expect(screen.getByText('Agreed by phone')).toBeInTheDocument();
  });

  it('opens the form for a change the server still takes, and only then', async () => {
    const first = await show(sent);
    await userEvent.click(named('Change this invoice')!);
    expect(await screen.findByDisplayValue('Tile the kitchen')).toBeEnabled();
    expect(screen.getByTestId('address')).toHaveTextContent('/invoices/9?edit=1');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await record();
    first.unmount();
    // An old link to change it, after a part was paid.
    saved = late;
    visit('/invoices/9?edit=1');
    await record();
  });

  it('is still a form while it is a draft', async () => {
    saved = { ...sent, status: 'draft', sent_at: undefined, email_times: undefined };
    visit();
    expect(await screen.findByDisplayValue('Tile the kitchen')).toBeEnabled();
  });

  it('says that it did not load, and shows no zero', async () => {
    api.bootstrap.mockRejectedValueOnce(new Error('down'));
    saved = late;
    visit();
    expect(await screen.findByText('Invoice unavailable')).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('$0.00');
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByText('owed, 10 days late')).toBeInTheDocument();
  });
});

describe('what is offered to whom', () => {
  // A viewer's menu would hold nothing but the button beside it.
  it.each([['a viewer', { role: 'viewer' }, false], ['a workspace whose plan ended', { isLapsed: true }, true]])('lets %s read and download', async (_who, state, more) => {
    Object.assign(who, state);
    await show(late);
    expect(buttons()).toEqual(['Download PDF']);
    if (more) expect(await menu()).toEqual(['Download PDF', 'Cancel invoice']);
    else expect(named('Invoice actions')).toBeNull();
    await userEvent.click(named('Download PDF')!);
    expect(api.pdf).toHaveBeenCalledWith(9, 42);
  });

  it('has no menu for a workspace whose plan ended once nothing is left to cancel', async () => {
    who.isLapsed = true;
    await show({ ...late, status: 'cancelled', amount_due: 0, deletable: true });
    expect(buttons()).toEqual(['Download PDF']);
    expect(named('Invoice actions')).toBeNull();
  });

  it('leaves out what the workspace does not have', async () => {
    who.tools = ['manualPayments'];
    await show(late);
    expect(buttons()).toEqual(['Record payment', 'Change due date or notes']);
    expect(await menu()).toEqual(['Download PDF', 'Duplicate', 'Cancel invoice']);
  });
});

const cancelled = { ...late, status: 'cancelled', amount_due: 0, cancelled_at: '2026-12-26T18:00:00Z', cancelled_by_name: 'Matteo Sample' };
const choose = async (name: string) => {
  await userEvent.click(screen.getByRole('button', { name: 'Invoice actions' }));
  await userEvent.click(await screen.findByRole('menuitem', { name }));
};

describe('cancelling', () => {
  it('says what it does before it does it, once, and shows who did it', async () => {
    await show(late);
    await choose('Cancel invoice');
    const dialog = screen.getByRole('dialog', { name: 'Cancel INV-1026?' });
    expect(dialog).toHaveAccessibleDescription([
      'The $1,060.00 still open is no longer owed.',
      'The $900.00 already paid stays on it. Cancelling gives nothing back.',
      'Your customer isn’t told. The link they have says that the invoice was cancelled, and takes no payment.',
      'INV-1026 keeps its number, and you can open it again.',
    ].join(' '));
    expect(within(dialog).getAllByRole('button').map((button) => button.textContent)).toEqual(expect.arrayContaining(['Keep it', 'Cancel invoice']));
    saved = cancelled;
    await userEvent.dblClick(within(dialog).getByRole('button', { name: 'Cancel invoice' }));
    await waitFor(() => expect(page()).toContain('$1,960.00cancelled Dec 26'));
    expect(api.cancel).toHaveBeenCalledExactlyOnceWith(9, 42);
    expect(lines()).toEqual(['Invoiced on INV-1026 Dec 5$1,960.00', 'Paid by check Dec 14−$900.00', 'Cancelled Dec 26by Matteo Sample−$1,060.00']);
    expect(owed()).toBe('Nothing owed$0.00');
    expect(screen.getByText('CANCELLED')).toBeInTheDocument();
    expect(buttons()).toEqual(['Download PDF', 'Open again']);
    expect(await menu()).toEqual(['Download PDF', 'Duplicate']);
  });

  it('is left alone by "Keep it"', async () => {
    await show(late);
    await choose('Cancel invoice');
    await userEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.cancel).not.toHaveBeenCalled();
  });

  it('mentions neither money that never came nor a schedule there is not', async () => {
    await show({ ...sent, is_recurring_source: true });
    await choose('Cancel invoice');
    const said = screen.getByRole('dialog');
    expect(said).not.toHaveTextContent('already paid');
    expect(said).toHaveTextContent('The $1,960.00 is no longer owed.');
    expect(said).toHaveTextContent('Its recurring schedule goes on.');
  });

  it('gives the server\'s reason and shows the invoice as it is now when it was paid in the meantime', async () => {
    api.cancel.mockRejectedValue(Object.assign(new Error('INV-1026 is paid, so there is nothing to cancel'), { reason: 'INVOICE_NOT_CANCELLABLE' }));
    await show(late);
    await choose('Cancel invoice');
    saved = settled;
    await userEvent.click(screen.getByRole('button', { name: 'Cancel invoice' }));
    await waitFor(() => expect(page()).toContain('paid Dec 20'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({ description: 'INV-1026 is paid, so there is nothing to cancel.' }));
  });

  it('can be tried again when it simply did not go through', async () => {
    api.cancel.mockRejectedValueOnce(new Error('Failed to fetch'));
    await show(late);
    await choose('Cancel invoice');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel invoice' }));
    await waitFor(() => expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({ description: 'That didn’t go through. Try again.' })));
    saved = cancelled;
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel invoice' }));
    await waitFor(() => expect(page()).toContain('cancelled Dec 26'));
    expect(api.cancel).toHaveBeenCalledTimes(2);
  });

  it('is taken back with one press', async () => {
    api.reopen.mockImplementation(() => new Promise((answer) => { setTimeout(() => answer({ amount_due: 1060 }), 50); }));
    await show(cancelled);
    saved = late;
    await userEvent.dblClick(named('Open again')!);
    await waitFor(() => expect(page()).toContain('owed, 10 days late'));
    expect(api.reopen).toHaveBeenCalledExactlyOnceWith(9, 42);
    expect(api.toast).toHaveBeenCalledWith({ title: 'INV-1026 is open again', description: '$1,060.00 is owed on it.' });
  });

  it('leaves Delete only for one that never had a payment', async () => {
    await show({ ...cancelled, amount_paid: 0, payments: [], deletable: true });
    await choose('Delete');
    await userEvent.click(await screen.findByRole('button', { name: 'Delete Invoice' }));
    await waitFor(() => expect(screen.getByTestId('address')).toHaveTextContent(/^\/invoices$/));
    expect(api.remove).toHaveBeenCalledExactlyOnceWith(9, 42);
  });

  it.each([['paid', settled], ['given back', { ...late, status: 'refunded', amount_due: 0 }]])('is not offered when it is %s', async (_state, invoice) => {
    await show({ ...invoice, deletable: false });
    expect(await menu()).not.toEqual(expect.arrayContaining([expect.stringMatching(/Cancel|Delete/)]));
  });

  it('is not for a viewer, and neither is taking it back or saying that a payment was a mistake', async () => {
    who.role = 'viewer';
    const first = await show(late);
    expect(named('Invoice actions')).toBeNull();
    expect(screen.queryByRole('button', { name: /Entered by mistake/ })).toBeNull();
    first.unmount();
    await show({ ...cancelled, deletable: true });
    expect(buttons()).toEqual(['Download PDF']);
    expect(named('Invoice actions')).toBeNull();
  });

  it('says where the money is when a card payment came in too late', async () => {
    await show({ ...cancelled, held_payment: { amount: 1060, currency: 'USD', at: '2026-12-26T18:05:00Z' } });
    expect(screen.getByRole('status')).toHaveTextContent('A card payment of $1,060.00 came in Dec 26 and isn’t on this invoice. The money is in your Stripe account. Once you have given it back there, this note goes away. Support has been told too.');
    expect(owed()).toBe('Nothing owed$0.00');
  });
});

describe('a payment entered by mistake', () => {
  const mistaken = payment(1, 900, { status: 'cancelled', cancelled_at: '2026-12-26T18:00:00Z', cancelled_by_name: 'Matteo Sample', notes: 'No. 2041' });

  it('is asked about only where somebody wrote it down by hand', async () => {
    await show(settled);
    expect(screen.getAllByRole('button', { name: /Entered by mistake/ }).map((button) => button.getAttribute('aria-label')))
      .toEqual(['Entered by mistake? Paid by check, $900.00']);
  });

  it('stays, crossed out, with who said so, and the invoice is what it was', async () => {
    await show(late);
    await userEvent.click(screen.getByRole('button', { name: /Entered by mistake/ }));
    const dialog = screen.getByRole('dialog', { name: 'Entered by mistake?' });
    expect(dialog).toHaveTextContent('Paid by check, $900.00, Dec 14');
    expect(dialog).toHaveAccessibleDescription(/counts nowhere\. INV-1026 goes back to what it was without this payment, even if that is late\. This can’t be undone\./);
    saved = { ...late, amount_paid: 0, amount_due: 1960, payments: [mistaken] };
    await userEvent.dblClick(screen.getByRole('button', { name: 'Mark as a mistake' }));
    await waitFor(() => expect(owed()).toBe('Still owed$1,960.00'));
    expect(api.mistake).toHaveBeenCalledExactlyOnceWith(1, 42);
    expect(lines().slice(1)).toEqual(['Paid by check Dec 14Entered by mistake. Marked Dec 26 by Matteo Sample.No. 2041−$900.00']);
    expect(within(screen.getByRole('region', { name: 'What was paid' })).getAllByText(/Paid by check|900/).map((words) => words.tagName)).toEqual(['S', 'S']);
    expect(screen.queryByRole('button', { name: /Entered by mistake/ })).toBeNull();
  });

  it('is never the day the invoice was paid, nor part of any sum', async () => {
    await show({ ...settled, amount_paid: 1960, payments: [payment(2, 1960, { payment_method: 'stripe', paid_at: '2026-12-18T18:00:00Z' }), { ...mistaken, paid_at: '2026-12-22' }] });
    expect(page()).toContain('paid Dec 18');
    expect(lines().slice(1)).toEqual(['Paid online Dec 18−$1,960.00', expect.stringContaining('Entered by mistake')]);
    expect(owed()).toBe('Paid in full$0.00');
  });
});

describe('money', () => {
  it('does not ask again for money that was given back, and its sums add up', async () => {
    const back = payment(3, 50, { payment_method: 'cash', refund_amount: 10, refunded_at: '2026-12-18T18:00:00Z', status: 'succeeded' });
    const first = await show({ ...late, status: 'partial', due_date: '2027-01-15', total: 86.4, amount_paid: 40, amount_refunded: 10, amount_due: 36.4, payments: [back] });
    expect(lines()).toEqual(['Invoiced on INV-1026 Dec 5$86.40', 'Paid in cash Dec 14$10.00 of it refunded Dec 18. It isn’t owed again.−$50.00']);
    expect(owed()).toBe('Still owed$36.40');
    first.unmount();
    // Closed because everything went back, though some of it was never paid.
    await show({ ...late, status: 'refunded', total: 86.4, amount_paid: 0, amount_refunded: 50, amount_due: 0, payments: [{ ...back, refund_amount: 50, status: 'refunded' }] });
    expect(page()).toContain('$86.40refunded');
    expect(lines().slice(1)).toEqual(['Paid in cash Dec 14All of it refunded Dec 18. It isn’t owed again.−$50.00', 'Not asked for after the refund−$36.40']);
    expect(owed()).toBe('Nothing owed$0.00');
  });

  it.each([
    ['a payment nobody wrote down', { status: 'partial', amount_paid: 900, amount_due: 1060, payments: [] }, ['Paid, no payment on record−$900.00'], 'Still owed$1,060.00'],
    ['more than was asked', { status: 'paid', amount_paid: 2000, amount_due: 0, payments: [payment(1, 2000, { notes: ' No. 2041 ' })] }, ['Paid by check Dec 14No. 2041−$2,000.00', 'Paid over the total$40.00'], 'Paid in full$0.00'],
    ['one that is not through', { status: 'sent', amount_paid: 0, amount_due: 1960, payments: [payment(1, 1960, { status: 'pending' }), payment(2, 50, { status: 'failed' })] }, [], 'Still owed$1,960.00'],
    ['one on a cancelled invoice', { status: 'cancelled', amount_paid: 900, amount_due: 0, payments: [payment(1, 900)] }, ['Paid by check Dec 14−$900.00', 'Cancelled−$1,060.00'], 'Nothing owed$0.00'],
  ])('adds up with %s', async (_case, state, expected, rest) => {
    await show({ ...late, ...state });
    expect(lines().slice(1)).toEqual(expected);
    expect(owed()).toBe(rest);
  });
});

describe('when its email came back', () => {
  const returned = (cause: string, more: object = {}) => ({
    ...late, email_return: { to: 'dana@example.com', addresses: ['dana@example.com'], cause, at: '2026-12-06T15:00:00Z', reached_customer: false, arrived_before: false, ...more },
  });

  it('says so instead of that it was sent, and opens the window with the address ready to change', async () => {
    await show(returned('address'));
    expect(screen.getByRole('status')).toHaveTextContent('The email to dana@example.com came back on Dec 6.');
    expect(page()).not.toContain('Sent Dec 5');
    expect(buttons()).toEqual(['Check address and resend', 'Record payment', 'Change due date or notes']);
    expect(await menu()).toContain('Send Reminder');
    await userEvent.click(named('Check address and resend')!);
    expect(await screen.findByLabelText('Send it to')).toHaveValue('dana@example.com');
    expect(screen.getByRole('button', { name: 'Resend invoice' })).toBeDisabled();
  });

  it('keeps the corrected address when the outcome of sending is not known', async () => {
    await show(returned('address'));
    api.send.mockRejectedValue(new Error('Email acceptance could not be verified'));
    await userEvent.click(named('Check address and resend')!);
    fireEvent.change(await screen.findByLabelText('Send it to'), { target: { value: 'dana.reyes@example.com' } });
    saved = { ...late, customer_email: 'dana.reyes@example.com' };
    api.get.mockResolvedValue(saved);
    await userEvent.click(screen.getByRole('button', { name: 'Resend invoice' }));
    await waitFor(() => expect(page()).toContain('dana.reyes@example.com'));
    expect(api.send).toHaveBeenCalledWith(9, 42, expect.objectContaining({ customerEmail: 'dana.reyes@example.com' }), expect.any(String));
    expect(screen.queryByText(/came back/)).toBeNull();
    expect(document.body).not.toHaveTextContent('dana@example.com');
  });

  it('offers the PDF first for an address the mail service blocks', async () => {
    await show(returned('blocked'));
    expect(screen.getByRole('status')).toHaveTextContent('The mail service blocks that address.');
    expect(buttons().slice(0, 2)).toEqual(['Download PDF', 'Record payment']);
    expect(await menu()).toEqual(expect.arrayContaining(['Resend Invoice', 'Send Reminder']));
  });

  it('only mentions a copy that came back', async () => {
    await show(returned('address', { addresses: ['books@example.com'], reached_customer: true }));
    expect(page()).toContain('Sent Dec 5, email opened Dec 6The copy to books@example.com came back on Dec 6.');
    expect(named('Check address and resend')).toBeNull();
  });

  it('is no news any more once it is paid', async () => {
    await show({ ...returned('address'), ...settled });
    expect(screen.queryByText(/came back/)).toBeNull();
  });
});

describe('its schedule', () => {
  it('shows the one it started, and does not offer another', async () => {
    api.schedule.mockResolvedValue({ id: 5, status: 'active', frequency: 'monthly', next_run_date: '2027-01-05' });
    await show({ ...late, recurring_source_template_id: 5 });
    expect(await screen.findByText(/Repeats monthly\. Next invoice/)).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Repeat this invoice' })).toBeChecked();
    expect(await menu()).not.toContain('Make Recurring');
  });

  it('says that it did not load instead of offering to start one', async () => {
    api.schedule.mockRejectedValue(new Error('down'));
    await show({ ...late, recurring_source_template_id: 5 });
    expect(await screen.findByText('The schedule did not load.')).toBeInTheDocument();
    expect(screen.queryByRole('switch')).toBeNull();
    api.schedule.mockResolvedValue({ id: 5, status: 'paused', frequency: 'monthly' });
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Paused. Existing invoices remain unchanged.')).toBeInTheDocument();
  });
});
