import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { EstimateDesk, MoneyDesk, MoneyDeskDebtor, MoneyDeskDocument } from '@/services/moneyDeskGraphql';
import { OwedCard } from './OwedCard';
import { askAhead } from './moneyAhead';

const fixture = vi.hoisted(() => ({
  role: 'owner', startsBelow: false,
  tools: new Set<string>(), closed: new Set<string>(), lapsed: false,
  money: vi.fn(), estimates: vi.fn(), invoice: vi.fn(), send: vi.fn(), convert: vi.fn(), toast: vi.fn(),
  estimate: vi.fn(), sendEstimate: vi.fn(),
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: fixture.toast }) }));
vi.mock('@/contexts/SubscriptionContext', () => ({ useSubscriptionState: () => ({ isLapsed: fixture.lapsed }), useOnPaidPlan: () => true }));
vi.mock('@/contexts/launch-access', () => ({
  useLaunch: () => ({ loading: false, error: null, has: (tool: string) => fixture.tools.has(tool), waiting: () => false, allows: (page: string) => !fixture.closed.has(page) }),
}));
vi.mock('@/pages/invoices/components/SendInvoiceModal', () => ({
  SendInvoiceModal: ({ mode, invoice: { invoice_number: invoiceNumber, customer_email: customerEmail }, senderName, onSend, sending }: { mode: string; invoice: { invoice_number: string; customer_email: string }; senderName: string; sending: boolean; onSend: (options: object) => void }) => (
    <div role="dialog" aria-label={`${mode} ${invoiceNumber} ${customerEmail} ${senderName}`}>
      <button disabled={sending} onClick={() => onSend({ subject: 'S', message: 'M', ccEmails: [], includePaymentLink: true, customerEmail })}>Send it</button>
    </div>
  ),
}));
vi.mock('@/services/moneyDeskGraphql', () => ({ getMoneyDesk: fixture.money, getEstimateDesk: fixture.estimates }));
vi.mock('@/services/invoicesApi', () => ({ getInvoice: fixture.invoice, sendInvoice: fixture.send }));
vi.mock('@/services/estimatesApi', () => ({ convertEstimateToInvoice: fixture.convert, getEstimate: fixture.estimate, sendEstimate: fixture.sendEstimate }));

const debtor = (id: number, name: string | null, late: boolean, owed: string, extra: Partial<MoneyDeskDebtor> = {}): MoneyDeskDebtor => ({
  key: `${late}:${id}`, late, name, phone: null, currency: 'USD', owed,
  invoices: [{ id, number: `INV-${id}`, dueDate: late ? '2026-12-15' : '2026-12-29', daysLate: late ? 11 : 0, owed, emailReturned: false }], ...extra,
});
const paper = (id: number, name: string, extra: Partial<MoneyDeskDocument> = {}): MoneyDeskDocument => ({ id, number: `N-${id}`, name, amount: '100.00', currency: 'USD', sentAt: null, viewedAt: null, validUntil: null, ...extra });
const none = { total: 0, rows: [] };
const desk = (over: Partial<MoneyDesk> = {}): MoneyDesk => ({
  asOfDate: '2026-12-26', hasInvoices: true,
  totals: [{ late: true, currency: 'USD', owed: '3490.00', customers: 2 }, { late: false, currency: 'USD', owed: '1840.00', customers: 1 }],
  debtors: [
    debtor(8, 'Diego Santos', true, '2990.00', { phone: '(520) 555-0195', invoices: [
      { id: 8, number: 'INV-8', dueDate: '2026-11-22', daysLate: 34, owed: '1840.00', emailReturned: false },
      { id: 28, number: 'INV-28', dueDate: '2026-12-19', daysLate: 7, owed: '1150.00', emailReturned: false }] }),
    debtor(9, 'Tom Becker', true, '500.00'),
    debtor(24, 'Greg Nolan', false, '1840.00', { invoices: [{ id: 24, number: 'INV-24', dueDate: '2027-01-03', daysLate: 0, owed: '1840.00', emailReturned: true }] }),
  ],
  returnedEmails: [{ invoiceId: 24, invoiceNumber: 'INV-24', name: 'Greg Nolan', emailReturn: { to: 'greg@example.test', addresses: ['greg@example.test'], cause: 'address', at: '2026-12-20T10:00:00Z', reached_customer: false, arrived_before: false } as MoneyDesk['returnedEmails'][number]['emailReturn'] }],
  drafts: { total: 1, rows: [paper(40, 'Omar Farouk')] }, ...over,
});
const papers = (over: Partial<EstimateDesk> = {}): EstimateDesk => ({
  hasEstimates: true, approved: { total: 1, rows: [paper(50, 'Nadia Khan')] }, drafts: { total: 1, rows: [paper(70, 'Iris Lam')] }, waiting: { total: 1, rows: [paper(60, 'Sam Whitlock', { sentAt: '2026-12-19T18:00:00Z' })] },
  ranOut: none, waitingSums: [{ currency: 'USD', amount: '100.00' }], ...over,
});

function Where() { const { pathname } = useLocation(); return <output aria-label="page">{pathname}</output>; }
const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const show = (client = newClient(), userId = 'lena') => render(
  <QueryClientProvider client={client}>
    <MemoryRouter initialEntries={['/dashboard']}><TooltipProvider>
      <main><OwedCard organizationId={1} userId={userId} organization={{ name: 'Northside Plumbing', role: fixture.role } as never} startsBelow={fixture.startsBelow} /></main><Where />
    </TooltipProvider></MemoryRouter>
  </QueryClientProvider>,
);
const page = () => screen.getByRole('status', { name: 'page' });
const text = () => screen.getByRole('main').textContent ?? '';
const line = (title: string) => screen.getByRole('button', { name: new RegExp(`^${title}`) });
/** Money and estimates are two questions, and either answer can come first. Grey blocks stand where one is still missing. */
const loaded = () => waitFor(() => expect(document.querySelector('.animate-pulse')).toBeNull());

beforeEach(() => {
  // The shared setup has a storage that keeps nothing.
  const kept = new Map<string, string>();
  vi.mocked(localStorage.getItem).mockImplementation((key) => kept.get(key) ?? null);
  vi.mocked(localStorage.setItem).mockImplementation((key, value) => { kept.set(key, value); });
  fixture.role = 'owner';
  fixture.startsBelow = false;
  fixture.tools = new Set(['invoiceDelivery', 'estimateDelivery', 'bulk']);
  fixture.closed = new Set();
  fixture.lapsed = false;
  for (const mock of [fixture.money, fixture.estimates, fixture.invoice, fixture.send, fixture.convert, fixture.toast, fixture.estimate, fixture.sendEstimate]) mock.mockReset();
  fixture.money.mockResolvedValue(desk());
  fixture.estimates.mockResolvedValue(papers());
});
afterEach(() => { vi.useRealTimers(); });

describe('estimates that ran out without an answer', () => {
  const over = (id: number, name: string, validUntil = '2026-12-22', amount = '4090.00') => paper(id, name, { validUntil, amount, sentAt: '2026-12-04T10:00:00Z' });
  const ranOut = { total: 2, rows: [over(7, 'Marcus Hill'), over(8, 'Lily Tran', '2026-12-20', '2760.00')] };
  const list = () => screen.getByRole('heading', { name: 'Waiting for a yes' }).closest('section')!;
  const rows = () => within(list()).getAllByRole('listitem').filter((row) => !row.closest('[hidden]')).map((row) => row.textContent);
  const again = () => screen.getByRole('button', { name: 'Send N-7 again, Marcus Hill' });
  const estimate = {
    id: 7, estimate_number: 'EST-1007', status: 'expired', customer_name: 'Marcus Hill', customer_email: 'marcus@example.test', currency: 'USD', total: 4090, subtotal: 4090,
    tax_amount: 0, discount_amount: 0, issue_date: '2026-12-04', valid_until: '2026-12-22', as_of_date: '2026-12-26', updated_at: 'then', items: [], sender: { name: 'Northside Plumbing' },
  };

  it('stand open and first under Waiting for a yes, and the line for the rest counts only the rest', async () => {
    fixture.estimates.mockResolvedValue(papers({ ranOut }));
    show();
    await loaded();
    expect(rows()).toEqual(['Marcus Hill$4,090.00Ran out Dec 22, no answerSend again', 'Lily Tran$2,760.00Ran out Dec 20, no answerSend again']);
    expect(line('Still open')).toHaveTextContent(/^Still open1\$100\.00$/);
    expect(line('Still open')).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(line('Still open'));
    expect(rows()).toHaveLength(3);
    expect(screen.getByRole('link', { name: 'Marcus Hill' })).toHaveAttribute('href', '/estimates/7');
  });

  it('need no line for the rest when nothing else waits for a yes', async () => {
    fixture.estimates.mockResolvedValue(papers({ ranOut, waiting: none, waitingSums: [] }));
    show();
    await loaded();
    expect(rows()).toHaveLength(2);
    expect(within(list()).queryByText(/still open|show/i)).toBeNull();
  });

  it('share one plain list with the others when there is nothing else, and say how many are left', async () => {
    fixture.money.mockResolvedValue(desk({ totals: [], debtors: [], returnedEmails: [], drafts: none }));
    const many = (count: number, from: number, name: string) => Array.from({ length: count }, (_, index) => over(from + index, `${name} ${index}`));
    fixture.estimates.mockResolvedValue(papers({ approved: none, drafts: none, ranOut, waiting: { total: 6, rows: many(6, 60, 'Asked') } }));
    const first = show();
    await loaded();
    expect(rows()).toHaveLength(5);
    expect(rows()[2]).toContain('Asked 0');
    expect(screen.getByRole('button', { name: 'Show 3 more' })).toBeInTheDocument();
    first.unmount();
    fixture.estimates.mockResolvedValue(papers({ approved: none, drafts: none, ranOut: { total: 9, rows: many(6, 80, 'Over') }, waiting: { total: 1, rows: many(1, 60, 'Asked') } }));
    show();
    await loaded();
    expect(rows().every((row) => row!.startsWith('Over'))).toBe(true);
    expect(rows()).toHaveLength(5);
    expect(screen.getByRole('button', { name: 'Show 5 more' })).toBeInTheDocument();
  });

  it('go out again from the row, which leaves once it was sent', async () => {
    fixture.estimates.mockResolvedValue(papers({ ranOut }));
    fixture.estimate.mockResolvedValue(estimate);
    show();
    await loaded();
    await userEvent.click(again());
    const dialog = await screen.findByRole('dialog', { name: 'Send EST-1007 again' });
    expect(dialog).toHaveAccessibleDescription('To marcus@example.test');
    expect(within(dialog).getByLabelText('Valid until')).toHaveValue('2027-01-25');
    expect(fixture.sendEstimate).not.toHaveBeenCalled();
    fixture.estimates.mockResolvedValue(papers({ ranOut: { total: 1, rows: [ranOut.rows[1]] } }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send again' }));
    expect(fixture.sendEstimate).toHaveBeenCalledWith(7, 1, expect.any(String), '2027-01-25');
    await waitFor(() => expect(screen.queryByText('Marcus Hill')).toBeNull());
    expect(screen.getByText('Lily Tran')).toBeInTheDocument();
    expect(fixture.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Sent again' }));
  });

  it('go back to the row when the owner presses Not yet, and say when one did not load', async () => {
    fixture.estimates.mockResolvedValue(papers({ ranOut }));
    fixture.estimate.mockRejectedValueOnce(new Error('down')).mockResolvedValue(estimate);
    show();
    await loaded();
    await userEvent.click(again());
    await waitFor(() => expect(fixture.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'The estimate did not load' })));
    await userEvent.click(again());
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Not yet' }));
    await waitFor(() => expect(again()).toHaveFocus());
  });

  it.each([['a viewer', () => { fixture.role = 'viewer'; }], ['an ended trial', () => { fixture.lapsed = true; }], ['a workspace without email', () => { fixture.tools.delete('estimateDelivery'); }]])('are only shown to %s', async (_who, set) => {
    set();
    fixture.estimates.mockResolvedValue(papers({ ranOut }));
    show();
    await loaded();
    expect(rows()[0]).toBe('Marcus Hill$4,090.00Ran out Dec 22, no answer');
    expect(screen.queryByRole('button', { name: /again/ })).toBeNull();
  });
});

describe('the answer asked for while the plan was loading', () => {
  it('is used, so the money is asked for once, and again on the next visit', async () => {
    askAhead(1, 'lena');
    const visit = show();
    await loaded();
    expect(screen.getByText('$5,330.00')).toBeInTheDocument();
    expect(fixture.money.mock.calls).toEqual([[1, { customers: 6, drafts: 6 }]]);
    expect(fixture.estimates.mock.calls).toEqual([[1, 6]]);
    visit.unmount();
    show();
    await loaded();
    expect(fixture.money).toHaveBeenCalledTimes(2);
    expect(fixture.estimates).toHaveBeenCalledTimes(2);
  });

  it('is in the first picture of the card when it is here already, and is still asked for once per visit', async () => {
    askAhead(1, 'lena');
    await new Promise((resolve) => setTimeout(resolve));
    const visit = show();
    expect(screen.getByText('$5,330.00')).toBeInTheDocument();
    expect(screen.queryByText('Loading')).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fixture.money).toHaveBeenCalledTimes(1);
    expect(fixture.estimates).toHaveBeenCalledTimes(1);
    visit.unmount();
    fixture.money.mockResolvedValueOnce(desk({ totals: [{ late: true, currency: 'USD', owed: '12.00', customers: 1 }] }));
    show();
    expect(await screen.findByText('$12.00')).toBeInTheDocument();
    expect(fixture.money).toHaveBeenCalledTimes(2);
    expect(fixture.estimates).toHaveBeenCalledTimes(2);
  });

  it.each([['another workspace', 2, 'lena'], ['another person', 1, 'mara']])('is never shown for %s', async (_whose, workspace, person) => {
    fixture.money.mockResolvedValueOnce(desk({ totals: [{ late: true, currency: 'USD', owed: '77777.00', customers: 1 }], debtors: [debtor(77, 'Not Yours', true, '77777.00')] }));
    askAhead(workspace, person);
    show();
    await loaded();
    expect(screen.getByText('$5,330.00')).toBeInTheDocument();
    expect(text()).not.toMatch(/77,777|Not Yours/);
    expect(fixture.money).toHaveBeenLastCalledWith(1, { customers: 6, drafts: 6 }, expect.any(AbortSignal));
  });

  it('is asked again when nobody came for it in time', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-26T18:00:00Z') });
    fixture.money.mockResolvedValueOnce(desk({ totals: [{ late: true, currency: 'USD', owed: '1.00', customers: 1 }] }));
    askAhead(1, 'lena');
    await Promise.resolve();
    vi.setSystemTime(new Date('2026-12-26T18:00:31Z'));
    show();
    await loaded();
    expect(screen.getByText('$5,330.00')).toBeInTheDocument();
    expect(fixture.money).toHaveBeenCalledTimes(2);
  });

  it('that failed says so in the card, and "Try again" asks for itself', async () => {
    fixture.money.mockRejectedValueOnce(new Error('down'));
    askAhead(1, 'lena');
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('$5,330.00')).toBeInTheDocument();
    expect(fixture.money).toHaveBeenCalledTimes(2);
  });
});

it('keeps the room it took last time while the figures are missing, so that nothing below it moves', async () => {
  const size = { width: 900, height: 412 };
  const measured: Array<() => void> = [];
  const Untouched = window.ResizeObserver;
  window.ResizeObserver = class { constructor(seen: ResizeObserverCallback) { measured.push(() => seen([], this)); } observe() {} unobserve() {} disconnect() {} };
  const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(() => size.width);
  const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => size.height);
  const kept = () => document.querySelector<HTMLElement>('[style*="min-height"]')?.style.minHeight;
  try {
    const first = show();
    expect(kept()).toBeUndefined();
    await loaded();
    measured.forEach((measure) => measure());
    // Leaving the page is no height.
    size.height = 0;
    measured.forEach((measure) => measure());
    first.unmount();
    const second = show();
    expect(kept()).toBe('412px');
    await loaded();
    expect(kept()).toBeUndefined();
    second.unmount();
    size.width = 700;
    show();
    expect(kept()).toBeUndefined();
    await loaded();
  } finally { window.ResizeObserver = Untouched; width.mockRestore(); height.mockRestore(); }
});

it('says who owes what, and each row says so to a screen reader too', async () => {
  show();
  await loaded();
  await userEvent.click(line('Not due yet'));
  await userEvent.click(line('Waiting for a yes'));
  expect(screen.getByText('$5,330.00')).toBeInTheDocument();
  expect(screen.getByRole('heading', { level: 2, name: 'Owed to you' })).toBeInTheDocument();
  expect(screen.getByRole('heading', { level: 3, name: /^Late ?\$3,490\.00$/ })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Tom Becker' })).toHaveAttribute('href', '/invoices/9');
  expect(screen.getByRole('button', { name: 'Remind Tom Becker about INV-9' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Call Diego Santos' })).toHaveAttribute('href', 'tel:5205550195');
  expect(screen.queryByRole('link', { name: 'Call Tom Becker' })).toBeNull();
  // An email that came back is looked into first: no reminder to an address that doesn't work.
  expect(screen.getByRole('link', { name: 'Check the email with INV-24, Greg Nolan' })).toHaveAttribute('href', '/invoices/24');
  expect(screen.getByRole('link', { name: 'Check the email, Greg Nolan' })).toHaveAttribute('href', '/invoices/24');
  expect(screen.queryByRole('button', { name: /^Remind Greg/ })).toBeNull();
  expect(screen.getByRole('button', { name: 'Make the invoice, Nadia Khan' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Check and send, Omar Farouk' })).toHaveAttribute('href', '/invoices/40');
  expect(screen.getByRole('link', { name: 'Check and send, Iris Lam' })).toHaveAttribute('href', '/estimates/70');
  expect(within(screen.getByRole('heading', { name: 'Waiting on you' }).closest('section')!).getAllByRole('listitem').map((row) => row.textContent)).toEqual([
    'Nadia Khan$100.00Estimate approvedMake the invoice', 'Omar Farouk$100.00Invoice not sent yetCheck and send', 'Iris Lam$100.00Estimate not sent yetCheck and send']);
  expect(screen.getByRole('link', { name: 'Sam Whitlock' })).toHaveAttribute('href', '/estimates/60');
  expect(text()).toContain('Sent Dec 19');
  expect(text()).not.toMatch(/Welcome back|undefined|null|NaN/);
});

it('says one invoice once: the sum carries the name of its only list', async () => {
  fixture.money.mockResolvedValue(desk({ totals: [{ late: false, currency: 'USD', owed: '450.00', customers: 1 }], debtors: [debtor(1, 'Dana Reyes', false, '450.00')], returnedEmails: [], drafts: none }));
  fixture.estimates.mockResolvedValue(papers({ approved: none, drafts: none, waiting: none }));
  show();
  await loaded();
  expect(within(screen.getByRole('region', { name: 'Not due yet' })).getByRole('link', { name: 'Dana Reyes' })).toBeInTheDocument();
  expect(screen.getAllByText('Not due yet')).toHaveLength(1);
  expect(screen.getAllByText('$450.00')).toHaveLength(2);
});

/** What the card fills with the colour the person picked. */
const filled = () => screen.getAllByRole('button').filter((button) => button.classList.contains('bg-primary')).map((button) => button.textContent);

it.each(['money', 'estimates', 'money and estimates'])('keeps that one main action when this did not load: %s', async (parts) => {
  for (const part of parts.split(' and ') as ('money' | 'estimates')[]) fixture[part].mockRejectedValue(new Error('down'));
  show();
  await loaded();
  expect(filled()).toEqual(['New estimate']);
  expect(screen.getByRole('button', { name: 'Try again' })).toHaveClass('interaction-button--neutral', 'border-input');
  // The title says it all: no line under it.
  expect(screen.getByRole('alert').querySelector('p')).toBeNull();
});

it('has one main action, in the colour the person picked, and the shared outline for the rest', async () => {
  const { unmount } = show();
  await loaded();
  expect(filled()).toEqual(['New estimate']);
  for (const name of ['New invoice', 'Remind Tom Becker about INV-9']) expect(screen.getByRole('button', { name })).toHaveClass('interaction-button--neutral', 'border-input');
  unmount();
  // Without estimates an invoice is where work starts.
  fixture.closed = new Set(['/estimates']);
  show();
  await loaded();
  expect(filled()).toEqual(['New invoice']);
});

describe('with several lists', () => {
  it('gives what asks for nothing one line each, and opens it in place by keyboard', async () => {
    show();
    await loaded();
    expect(line('Not due yet')).toHaveTextContent(/^Not due yet1\$1,840\.00$/);
    expect(line('Waiting for a yes')).toHaveTextContent(/^Waiting for a yes1\$100\.00$/);
    expect(screen.queryByRole('link', { name: 'Greg Nolan' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Sam Whitlock' })).toBeNull();
    // What asks for something keeps its rows.
    expect(screen.getByRole('button', { name: 'Remind Tom Becker about INV-9' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Omar Farouk' })).toBeInTheDocument();
    line('Not due yet').focus();
    await userEvent.keyboard('{Enter}');
    expect(line('Not due yet')).toHaveAttribute('aria-expanded', 'true');
    expect(line('Not due yet')).toHaveFocus();
    expect(within(document.getElementById(line('Not due yet').getAttribute('aria-controls')!)!).getByRole('link', { name: 'Greg Nolan' })).toBeInTheDocument();
    expect(line('Waiting for a yes')).toHaveAttribute('aria-expanded', 'false');
  });

  it('remembers what this person left open, and nobody else\'s choice', async () => {
    const first = show(newClient(), 'lena');
    await loaded();
    await userEvent.click(line('Waiting for a yes'));
    first.unmount();
    const other = show(newClient(), 'ada');
    await loaded();
    expect(line('Waiting for a yes')).toHaveAttribute('aria-expanded', 'false');
    other.unmount();
    show(newClient(), 'lena');
    await loaded();
    expect(line('Waiting for a yes')).toHaveAttribute('aria-expanded', 'true');
    expect(line('Not due yet')).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(line('Waiting for a yes'));
    expect(line('Waiting for a yes')).toHaveAttribute('aria-expanded', 'false');
  });

  it('counts and adds up all of them, also the ones it was not sent', async () => {
    fixture.money.mockResolvedValue(desk({ totals: [{ late: true, currency: 'USD', owed: '500.00', customers: 1 }, { late: false, currency: 'USD', owed: '9000.00', customers: 40 }],
      debtors: [debtor(9, 'Tom Becker', true, '500.00'), ...Array.from({ length: 6 }, (_, index) => debtor(100 + index, `Customer ${index}`, false, '10.00'))], returnedEmails: [] }));
    fixture.estimates.mockResolvedValue(papers({ waiting: { total: 12, rows: Array.from({ length: 6 }, (_, index) => paper(500 + index, `Asked ${index}`)) },
      waitingSums: [{ currency: 'USD', amount: '7000.50' }, { currency: 'EUR', amount: '20.00' }] }));
    show();
    await loaded();
    expect(line('Not due yet')).toHaveTextContent(/^Not due yet40\$9,000\.00$/);
    expect(line('Waiting for a yes')).toHaveTextContent(/^Waiting for a yes12\$7,000\.50 \+ €20\.00$/);
    await userEvent.click(line('Waiting for a yes'));
    expect(screen.getAllByRole('link', { name: /^Asked/ })).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'Show 9 more' })).toBeInTheDocument();
  });

  it('leaves the rows open when nothing else asks for anything, and when there are only two', async () => {
    const quiet = { returnedEmails: [], drafts: none };
    fixture.money.mockResolvedValue(desk({ totals: [{ late: false, currency: 'USD', owed: '30.00', customers: 3 }], debtors: [1, 2, 3].map((id) => debtor(id, `Customer ${id}`, false, '10.00')), ...quiet }));
    fixture.estimates.mockResolvedValue(papers({ approved: none, drafts: none }));
    const first = show();
    await loaded();
    expect(screen.getAllByRole('link', { name: /^Customer/ })).toHaveLength(3);
    expect(line('Waiting for a yes')).toHaveAttribute('aria-expanded', 'false');
    first.unmount();
    fixture.money.mockResolvedValue(desk({ totals: [{ late: true, currency: 'USD', owed: '10.00', customers: 1 }], debtors: [debtor(1, 'Dana Reyes', true, '10.00')], ...quiet }));
    show();
    await loaded();
    expect(screen.getByRole('link', { name: 'Dana Reyes' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sam Whitlock' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Waiting/ })).toBeNull();
  });
});

it('opens a customer with several invoices in place, by keyboard', async () => {
  show();
  const row = await screen.findByRole('button', { name: 'Diego Santos' });
  expect(row).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByRole('link', { name: 'INV-28' })).toBeNull();
  row.focus();
  await userEvent.keyboard('{Enter}');
  expect(row).toHaveAttribute('aria-expanded', 'true');
  const invoices = within(document.getElementById(row.getAttribute('aria-controls')!)!);
  expect(invoices.getByRole('link', { name: 'INV-8' })).toHaveAttribute('href', '/invoices/8');
  expect(invoices.getAllByRole('listitem').map((line) => line.textContent)).toEqual(['INV-8 · 34 days late$1,840.00', 'INV-28 · 7 days late$1,150.00']);
});

it('reminds from the same window as the invoice list, then asks the server again', async () => {
  fixture.invoice.mockResolvedValue({ id: 9, invoice_number: 'INV-9', customer_name: 'Tom Becker', customer_email: 'tom@example.test', amount_due: 500, total: 1000, currency: 'USD' });
  fixture.send.mockResolvedValue({ emailSent: true });
  show();
  await userEvent.click(await screen.findByRole('button', { name: 'Remind Tom Becker about INV-9' }));
  const dialog = await screen.findByRole('dialog', { name: 'reminder INV-9 tom@example.test Northside Plumbing' });
  await userEvent.click(within(dialog).getByRole('button', { name: 'Send it' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(fixture.send).toHaveBeenCalledTimes(1);
  expect(fixture.send).toHaveBeenCalledWith(9, 1, expect.objectContaining({ resend: true, includePaymentLink: true }), expect.any(String));
  expect(fixture.toast).toHaveBeenCalledWith({ title: 'Reminder sent', description: 'Sent to tom@example.test.' });
  await waitFor(() => expect(fixture.money).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Remind Tom Becker about INV-9' })).toHaveFocus());
});

it('keeps the reminder open when it did not go out', async () => {
  fixture.invoice.mockResolvedValue({ id: 9, invoice_number: 'INV-9', customer_email: 'tom@example.test' });
  fixture.send.mockRejectedValue(new Error('no'));
  show();
  await userEvent.click(await screen.findByRole('button', { name: 'Remind Tom Becker about INV-9' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Send it' }));
  await waitFor(() => expect(fixture.toast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'destructive' })));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Send it' })).toBeEnabled());
});

it('makes the invoice of an approved estimate once and opens it', async () => {
  let made: (value: { invoice_id: number }) => void = () => {};
  fixture.convert.mockReturnValue(new Promise((resolve) => { made = resolve; }));
  show();
  const button = await screen.findByRole('button', { name: 'Make the invoice, Nadia Khan' });
  await userEvent.click(button);
  expect(button).toHaveAttribute('aria-disabled', 'true');
  expect(button).toHaveFocus();
  await userEvent.click(button);
  made({ invoice_id: 77 });
  await waitFor(() => expect(page()).toHaveTextContent('/invoices/77'));
  expect(fixture.convert).toHaveBeenCalledTimes(1);
});

it('says when the invoice was not made, and lets the owner try again', async () => {
  fixture.convert.mockRejectedValue(new Error('no'));
  show();
  await userEvent.click(await screen.findByRole('button', { name: 'Make the invoice, Nadia Khan' }));
  await waitFor(() => expect(fixture.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'The invoice was not made' })));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Make the invoice, Nadia Khan' })).not.toHaveAttribute('aria-disabled'));
  expect(page()).toHaveTextContent('/dashboard');
});

it('says how many more there are and what they owe, and shows them in place', async () => {
  const all = Array.from({ length: 70 }, (_, index) => debtor(100 + index, `Customer ${index}`, true, '10.01'));
  fixture.money.mockImplementation(async (_organization: number, { customers }: { customers: number }) => desk({
    totals: [{ late: true, currency: 'USD', owed: '700.70', customers: 70 }], debtors: all.slice(0, customers), returnedEmails: [],
  }));
  show();
  const more = await screen.findByRole('button', { name: 'Show 50 of 67 more' });
  expect(more.parentElement).toHaveTextContent('$670.67');
  expect(screen.getAllByRole('link', { name: /^Customer/ })).toHaveLength(3);
  await userEvent.click(more);
  expect(await screen.findByRole('button', { name: 'Show 15 more' })).toBeInTheDocument();
  expect(screen.getAllByRole('link', { name: /^Customer/ })).toHaveLength(55);
  // The sum above is the sum of this list, so it is said once.
  expect(screen.getAllByText('$700.70')).toHaveLength(1);
});

describe('two questions, and either answer can come first', () => {
  /** The next answer comes when the test gives it. */
  const hold = <T,>(mock: { mockReturnValueOnce: (answer: Promise<T>) => unknown }) => {
    let give!: (answer: T) => void;
    let refuse!: (reason: Error) => void;
    mock.mockReturnValueOnce(new Promise<T>((resolve, reject) => { give = resolve; refuse = reject; }));
    return { give, refuse };
  };
  const rowsUnder = (title: string) => {
    const section = screen.queryByRole('heading', { name: title })?.closest('section');
    return section ? within(section).getAllByRole('listitem').map((row) => row.querySelector('a')!.textContent) : [];
  };
  /** Every state "Waiting on you" was in, also the ones that were there for a moment only. */
  const watchRows = () => {
    const seen: (string | null)[][] = [];
    const look = () => {
      const now = rowsUnder('Waiting on you');
      if (now.length > 0 && now.join() !== seen.at(-1)?.join()) seen.push(now);
    };
    const observer = new MutationObserver(look);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    look();
    return { seen, stop: () => observer.disconnect() };
  };
  const staysPut = (states: (string | null)[][]) => states.forEach((state, index) => {
    if (index > 0) expect(state.slice(0, states[index - 1].length)).toEqual(states[index - 1]);
  });
  const newAccount = desk({ hasInvoices: false, totals: [], debtors: [], returnedEmails: [], drafts: none });

  it('money first: the sum is there at once, and the lists wait for the estimates', async () => {
    const estimates = hold<EstimateDesk>(fixture.estimates);
    show();
    const rows = watchRows();
    expect(await screen.findByText('$5,330.00')).toBeInTheDocument();
    expect(screen.getByText('Loading')).toHaveAttribute('role', 'status');
    expect(text()).not.toMatch(/Tom Becker|Omar Farouk|Waiting|Unable/);
    estimates.give(papers());
    await loaded();
    rows.stop();
    expect(rows.seen).toEqual([['Nadia Khan', 'Omar Farouk', 'Iris Lam']]);
    expect(line('Waiting for a yes')).toHaveTextContent('$100.00');
    expect(text()).not.toContain('Loading');
  });

  it('estimates first: no work without the invoices in it, and new work can be started', async () => {
    const money = hold<MoneyDesk>(fixture.money);
    show();
    const rows = watchRows();
    await waitFor(() => expect(fixture.estimates).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(text()).not.toMatch(/Nadia Khan|Waiting|Nothing right now|Unable|\$/);
    expect(screen.getByRole('button', { name: 'New estimate' })).toBeEnabled();
    money.give(desk());
    await loaded();
    rows.stop();
    expect(rows.seen).toEqual([['Nadia Khan', 'Omar Farouk', 'Iris Lam']]);
  });

  it.each(['money', 'estimates'] as const)('%s late and then refused: it says so, and the other half is there', async (late) => {
    const answer = hold<never>(fixture[late]);
    show();
    await waitFor(() => expect(fixture[late === 'money' ? 'estimates' : 'money']).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(rowsUnder('Waiting on you')).toEqual([]);
    answer.refuse(new Error('down'));
    await loaded();
    expect(screen.getByText(late === 'money' ? 'Unable to load your invoices' : 'Unable to load your estimates')).toBeInTheDocument();
    expect(rowsUnder('Waiting on you')).toEqual(late === 'money' ? ['Nadia Khan', 'Iris Lam'] : ['Omar Farouk']);
  });

  it.each([
    ['money', 'a new account', { hasEstimates: false, approved: none, drafts: none, waiting: none, ranOut: none }, false],
    ['estimates', 'a new account', { hasEstimates: false, approved: none, drafts: none, waiting: none, ranOut: none }, false],
    ['money', 'an account with estimates only', papers(), true],
    ['estimates', 'an account with estimates only', papers(), true],
  ] as const)('%s first, %s: leaves the start to the get-started card until there is something', async (first, _who, estimateAnswer, comes) => {
    fixture.startsBelow = true;
    const money = hold<MoneyDesk>(fixture.money);
    const estimates = hold<EstimateDesk>(fixture.estimates);
    show();
    const said = new Set<string>();
    const observer = new MutationObserver(() => { if (text()) said.add(text().match(/Nothing right now|Loading/)?.[0] ?? 'the card'); });
    observer.observe(document.body, { childList: true, subtree: true });
    expect(text()).toBe('');
    const answers = [() => money.give(newAccount), () => estimates.give(estimateAnswer as EstimateDesk)];
    if (first === 'estimates') answers.reverse();
    answers[0]();
    await new Promise((resolve) => setTimeout(resolve, 50));
    answers[1]();
    await waitFor(() => expect(fixture.estimates).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 50));
    observer.disconnect();
    if (comes) expect(text()).toContain('Nothing right now');
    else { expect(text()).toBe(''); expect([...said]).toEqual([]); }
  });

  it.each(['money', 'estimates'] as const)('%s first after "Show more": the rows under a finger stay where they are', async (first) => {
    const approved = Array.from({ length: 9 }, (_, index) => paper(300 + index, `Approved ${index}`));
    const unsent = Array.from({ length: 9 }, (_, index) => paper(400 + index, `Unsent ${index}`));
    const moneyFor = (count: number) => desk({ drafts: { total: 9, rows: unsent.slice(0, count) } });
    const estimatesFor = (count: number) => papers({ approved: { total: 9, rows: approved.slice(0, count) } });
    fixture.money.mockResolvedValue(moneyFor(6));
    fixture.estimates.mockResolvedValue(estimatesFor(6));
    show();
    await loaded();
    const rows = watchRows();
    const money = hold<MoneyDesk>(fixture.money);
    const estimates = hold<EstimateDesk>(fixture.estimates);
    await userEvent.click(screen.getByRole('button', { name: 'Show 16 more' }));
    expect(rowsUnder('Waiting on you').slice(0, 3)).toEqual(['Approved 0', 'Approved 1', 'Approved 2']);
    expect(screen.getByRole('button', { name: 'Loading...' })).toHaveAttribute('aria-disabled', 'true');
    const answers = [() => money.give(moneyFor(9)), () => estimates.give(estimatesFor(9))];
    if (first === 'estimates') answers.reverse();
    answers[0]();
    await new Promise((resolve) => setTimeout(resolve, 50));
    answers[1]();
    await waitFor(() => expect(rowsUnder('Waiting on you')).toEqual([...approved, ...unsent].map((row) => row.name).concat('Iris Lam')));
    rows.stop();
    expect(rows.seen.length).toBeGreaterThan(1);
    staysPut(rows.seen);
  });

  it('asked again on coming back to the page: what was there stays until the new answer', async () => {
    const client = newClient();
    const { unmount } = show(client);
    await loaded();
    const before = text();
    unmount();
    const money = hold<MoneyDesk>(fixture.money);
    const estimates = hold<EstimateDesk>(fixture.estimates);
    show(client);
    expect(text()).toBe(before);
    estimates.give(papers());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(text()).toBe(before);
    money.give(desk({ totals: [{ late: true, currency: 'USD', owed: '2990.00', customers: 1 }] }));
    expect(await screen.findAllByText('$2,990.00')).not.toHaveLength(0);
    await waitFor(() => expect(text()).not.toContain('$5,330.00'));
  });

  it('asked again after a reminder: what was there stays until the new answer', async () => {
    fixture.invoice.mockResolvedValue({ id: 9, invoice_number: 'INV-9', customer_email: 'tom@example.test' });
    fixture.send.mockResolvedValue({ emailSent: true });
    show();
    await loaded();
    const before = text();
    await userEvent.click(screen.getByRole('button', { name: 'Remind Tom Becker about INV-9' }));
    const send = await screen.findByRole('button', { name: 'Send it' });
    const money = hold<MoneyDesk>(fixture.money);
    await userEvent.click(send);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(fixture.money).toHaveBeenCalledTimes(2));
    expect(text()).toBe(before);
    money.give(desk());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Remind Tom Becker about INV-9' })).toHaveFocus());
  });
});

describe('never a wrong zero', () => {
  const failed = new Error('down');

  it('shows no sum while it is still asking', async () => {
    fixture.money.mockReturnValue(new Promise(() => {}));
    fixture.estimates.mockReturnValue(new Promise(() => {}));
    show();
    expect(await screen.findByText('Loading')).toHaveAttribute('role', 'status');
    expect(text()).not.toMatch(/\$|Nothing right now/);
  });

  it('keeps the estimates when the invoices fail', async () => {
    fixture.money.mockRejectedValue(failed);
    show();
    await loaded();
    expect(screen.getByText('Unable to load your invoices')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Nadia Khan' })).toBeInTheDocument();
    expect(text()).not.toMatch(/Nothing right now|\$0/);
    fixture.money.mockResolvedValue(desk());
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('$5,330.00')).toBeInTheDocument();
  });

  it('keeps the money when the estimates fail', async () => {
    fixture.estimates.mockRejectedValue(failed);
    show();
    await loaded();
    expect(screen.getByText('Unable to load your estimates')).toBeInTheDocument();
    expect(screen.getByText('$5,330.00')).toBeInTheDocument();
  });

  it('doesn\'t call an account new when one of the two failed', async () => {
    fixture.startsBelow = true;
    fixture.money.mockResolvedValue(desk({ hasInvoices: false, totals: [], debtors: [], returnedEmails: [], drafts: none }));
    fixture.estimates.mockRejectedValue(failed);
    show();
    expect(await screen.findByText('Unable to load your estimates')).toBeInTheDocument();
  });

  it('says it once when both fail, and work can still be started', async () => {
    fixture.money.mockRejectedValue(failed);
    fixture.estimates.mockRejectedValue(failed);
    show();
    await loaded();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByText('Unable to load what you are owed')).toBeInTheDocument();
    expect(text()).not.toContain('$');
    expect(screen.getByRole('button', { name: 'New estimate' })).toBeInTheDocument();
    fixture.money.mockResolvedValue(desk());
    fixture.estimates.mockResolvedValue(papers());
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('$5,330.00')).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Nadia Khan' })).toBeInTheDocument();
  });

  it('takes the old figures away when they can\'t be confirmed any more', async () => {
    fixture.invoice.mockResolvedValue({ id: 9, invoice_number: 'INV-9', customer_email: 'tom@example.test' });
    fixture.send.mockResolvedValue({ emailSent: true });
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Remind Tom Becker about INV-9' }));
    fixture.money.mockRejectedValue(failed);
    await userEvent.click(await screen.findByRole('button', { name: 'Send it' }));
    expect(await screen.findByText('Unable to load your invoices')).toBeInTheDocument();
    expect(text()).not.toContain('$5,330.00');
  });
});

describe('who sees what', () => {
  const empty = () => {
    fixture.money.mockResolvedValue(desk({ hasInvoices: false, totals: [], debtors: [], returnedEmails: [], drafts: none }));
    fixture.estimates.mockResolvedValue({ hasEstimates: false, approved: none, drafts: none, waiting: none, ranOut: none });
  };

  it('lets a new account that put the get-started card away start here', async () => {
    empty();
    show();
    expect(await screen.findByText('Nothing right now')).toBeInTheDocument();
    expect(text()).not.toContain('$');
    await userEvent.click(screen.getByRole('button', { name: 'New estimate' }));
    // The router lets React finish a page change when it has time, so the address can follow a moment later.
    await waitFor(() => expect(page()).toHaveTextContent('/estimates/new'));
  });

  it('shows the first estimate somebody saved, before it was ever sent', async () => {
    empty();
    fixture.estimates.mockResolvedValue(papers({ approved: none, waiting: none }));
    show();
    await loaded();
    const waiting = within(screen.getByRole('heading', { name: 'Waiting on you' }).closest('section')!);
    expect(waiting.getByRole('link', { name: 'Iris Lam' })).toHaveAttribute('href', '/estimates/70');
    expect(waiting.getByText('Estimate not sent yet')).toBeInTheDocument();
    expect(text()).toContain('Nothing right now');
    expect(text()).not.toContain('Waiting for a yes');
    await userEvent.click(waiting.getByRole('link', { name: 'Check and send, Iris Lam' }));
    await waitFor(() => expect(page()).toHaveTextContent('/estimates/70'));
  });

  it('counts the estimates that were not sent, and shows the rest of them in place', async () => {
    const all = Array.from({ length: 12 }, (_, index) => paper(200 + index, `Draft ${index}`));
    fixture.estimates.mockImplementation(async (_organization: number, limit: number) => papers({ drafts: { total: 12, rows: all.slice(0, limit) } }));
    show();
    const more = await screen.findByRole('button', { name: 'Show 11 more' });
    expect(screen.getAllByRole('link', { name: /^Draft/ })).toHaveLength(1);
    await userEvent.click(more);
    await waitFor(() => expect(screen.getAllByRole('link', { name: /^Draft/ })).toHaveLength(12));
    expect(screen.queryByRole('button', { name: /^Show/ })).toBeNull();
  });

  it('offers no estimate where there are none', async () => {
    empty();
    fixture.closed = new Set(['/estimates']);
    show();
    expect(await screen.findByRole('button', { name: 'New invoice' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New estimate' })).toBeNull();
    expect(fixture.estimates).not.toHaveBeenCalled();
  });

  it('says when nobody owes anything', async () => {
    fixture.money.mockResolvedValue(desk({ totals: [], debtors: [], returnedEmails: [], drafts: none }));
    fixture.estimates.mockResolvedValue(papers({ approved: none, drafts: none, waiting: none }));
    show();
    await loaded();
    expect(screen.getByText('Nothing right now')).toBeInTheDocument();
    expect(text()).not.toMatch(/Late|Not due yet|Waiting|\$/);
  });

  it.each([['a read-only member', () => { fixture.role = 'viewer'; }], ['an ended trial', () => { fixture.lapsed = true; }]])(
    'lets %s read everything and offers nothing that would be refused', async (_who, make) => {
      make();
      show();
      await loaded();
      expect(screen.getByText('$5,330.00')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /New|Remind|Make/ })).toBeNull();
      expect(text()).not.toMatch(/Check and send|Make the invoice/);
      expect(screen.getByRole('link', { name: 'Omar Farouk' })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Iris Lam' })).toHaveAttribute('href', '/estimates/70');
      expect(screen.getByRole('link', { name: 'Call Diego Santos' })).toBeInTheDocument();
    });

  it('offers no email where the workspace can\'t send one', async () => {
    fixture.tools = new Set();
    show();
    await loaded();
    expect(screen.getByRole('link', { name: 'Open, Omar Farouk' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open, Iris Lam' })).toHaveAttribute('href', '/estimates/70');
    expect(screen.queryByRole('button', { name: /^Remind/ })).toBeNull();
  });

  it('names a customer nobody named, and shows long names and sums whole', async () => {
    const long = 'Kaltenbrunner-Schreiber & Montgomery Property Management Holdings of Southern Arizona LLC';
    fixture.money.mockResolvedValue(desk({ totals: [{ late: true, currency: 'USD', owed: '1284360.75', customers: 2 }], debtors: [debtor(1, long, true, '1284350.75'), debtor(2, null, true, '10.00')], returnedEmails: [] }));
    show();
    expect(await screen.findByRole('link', { name: long })).toBeInTheDocument();
    expect(screen.getByText('$1,284,350.75')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Unknown' })).toHaveAttribute('href', '/invoices/2');
  });
});

it('says the same whatever the clock of the computer says', async () => {
  const seen: string[] = [];
  for (const now of ['2026-12-26T12:00:00Z', '2031-06-01T12:00:00Z', '2020-01-01T12:00:00Z']) {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(now) });
    const { unmount } = show();
    await loaded();
    seen.push(text());
    unmount();
    vi.useRealTimers();
  }
  expect(seen[0]).toContain('34 days late');
  expect(new Set(seen).size).toBe(1);
});
