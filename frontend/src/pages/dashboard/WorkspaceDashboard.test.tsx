import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { EstimateDesk, MoneyDesk, MoneyDeskDebtor, MoneyDeskDocument } from '@/services/moneyDeskGraphql';
import { WorkspaceDashboard } from './WorkspaceDashboard';

const fixture = vi.hoisted(() => ({
  organization: { organizationId: 1, organization: { name: 'Northside Plumbing', role: 'owner' }, error: null as unknown },
  tools: new Set<string>(), closed: new Set<string>(), lapsed: false,
  money: vi.fn(), estimates: vi.fn(), invoice: vi.fn(), send: vi.fn(), convert: vi.fn(), toast: vi.fn(),
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: fixture.toast }) }));
vi.mock('@/hooks/useOrganization', () => ({ useOrganization: () => fixture.organization }));
vi.mock('@/contexts/SubscriptionContext', () => ({ useSubscriptionState: () => ({ isLapsed: fixture.lapsed }) }));
vi.mock('@/contexts/launch-access', () => ({
  useLaunch: () => ({ loading: false, error: null, has: (tool: string) => fixture.tools.has(tool), waiting: () => false, allows: (page: string) => !fixture.closed.has(page) }),
}));
vi.mock('@/components/layout/PageLayout', () => ({
  PageLayout: ({ children, headerTools }: { children: ReactNode; headerTools?: { primaryAction?: ReactNode; secondaryAction?: ReactNode } }) =>
    <main><div data-testid="header">{headerTools?.secondaryAction}{headerTools?.primaryAction}</div>{children}</main>,
}));
vi.mock('@/pages/invoices/components/SendInvoiceModal', () => ({
  SendInvoiceModal: ({ mode, invoiceNumber, customerEmail, senderName, onSend, sending }: { mode: string; invoiceNumber: string; customerEmail: string; senderName: string; sending: boolean; onSend: (options: object) => void }) => (
    <div role="dialog" aria-label={`${mode} ${invoiceNumber} ${customerEmail} ${senderName}`}>
      <button disabled={sending} onClick={() => onSend({ subject: 'S', message: 'M', ccEmails: [], includePaymentLink: true, customerEmail })}>Send it</button>
    </div>
  ),
}));
vi.mock('@/services/moneyDeskGraphql', () => ({ getMoneyDesk: fixture.money, getEstimateDesk: fixture.estimates }));
vi.mock('@/services/invoicesApi', () => ({ getInvoice: fixture.invoice, sendInvoice: fixture.send }));
vi.mock('@/services/estimatesApi', () => ({ convertEstimateToInvoice: fixture.convert }));

const debtor = (id: number, name: string | null, late: boolean, owed: string, extra: Partial<MoneyDeskDebtor> = {}): MoneyDeskDebtor => ({
  key: `${late}:${id}`, late, name, phone: null, currency: 'USD', owed,
  invoices: [{ id, number: `INV-${id}`, dueDate: late ? '2026-12-15' : '2026-12-29', daysLate: late ? 11 : 0, owed, emailReturned: false }], ...extra,
});
const paper = (id: number, name: string, extra: Partial<MoneyDeskDocument> = {}): MoneyDeskDocument => ({ id, number: `N-${id}`, name, amount: '100.00', currency: 'USD', sentAt: null, viewedAt: null, ...extra });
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
  hasEstimates: true, approved: { total: 1, rows: [paper(50, 'Nadia Khan')] }, drafts: { total: 1, rows: [paper(70, 'Iris Lam')] }, waiting: { total: 1, rows: [paper(60, 'Sam Whitlock', { sentAt: '2026-12-19T18:00:00Z' })] }, ...over,
});

function Where() { const { pathname } = useLocation(); return <output aria-label="page">{pathname}</output>; }
const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const show = (client = newClient()) => render(
  <QueryClientProvider client={client}>
    <MemoryRouter initialEntries={['/dashboard']}><TooltipProvider><WorkspaceDashboard /><Where /></TooltipProvider></MemoryRouter>
  </QueryClientProvider>,
);
const page = () => screen.getByRole('status', { name: 'page' });
const text = () => screen.getByRole('main').textContent ?? '';
/** Money and estimates are two questions, and either answer can come first. Grey blocks stand where one is still missing. */
const loaded = () => waitFor(() => expect(document.querySelector('.animate-pulse')).toBeNull());

beforeEach(() => {
  fixture.organization = { organizationId: 1, organization: { name: 'Northside Plumbing', role: 'owner' }, error: null };
  fixture.tools = new Set(['invoiceDelivery', 'estimateDelivery', 'bulk']);
  fixture.closed = new Set();
  fixture.lapsed = false;
  for (const mock of [fixture.money, fixture.estimates, fixture.invoice, fixture.send, fixture.convert, fixture.toast]) mock.mockReset();
  fixture.money.mockResolvedValue(desk());
  fixture.estimates.mockResolvedValue(papers());
});
afterEach(() => { vi.useRealTimers(); });

it('says who owes what, and each row says so to a screen reader too', async () => {
  show();
  await loaded();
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
  const more = await screen.findByRole('button', { name: 'Show 50 of 62 more' });
  expect(more.parentElement).toHaveTextContent('$620.62');
  expect(screen.getAllByRole('link', { name: /^Customer/ })).toHaveLength(8);
  await userEvent.click(more);
  expect(await screen.findByRole('button', { name: 'Show 12 more' })).toBeInTheDocument();
  expect(screen.getAllByRole('link', { name: /^Customer/ })).toHaveLength(58);
  expect(screen.getAllByText('$700.70')).toHaveLength(2);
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

  it('money first: it can be used at once, and the work waits for the estimates', async () => {
    const estimates = hold<EstimateDesk>(fixture.estimates);
    show();
    const rows = watchRows();
    expect(await screen.findByText('$5,330.00')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remind Tom Becker about INV-9' })).toBeEnabled();
    expect(screen.getByRole('status', { name: '' })).toHaveTextContent('Loading estimates');
    expect(text()).not.toMatch(/Omar Farouk|Waiting|Unable/);
    estimates.give(papers());
    await loaded();
    rows.stop();
    expect(rows.seen).toEqual([['Nadia Khan', 'Omar Farouk', 'Iris Lam']]);
    expect(rowsUnder('Waiting for a yes')).toEqual(['Sam Whitlock']);
    expect(text()).not.toContain('Loading');
  });

  it('estimates first: no work without the invoices in it, and new work can be started', async () => {
    const money = hold<MoneyDesk>(fixture.money);
    show();
    const rows = watchRows();
    await waitFor(() => expect(fixture.estimates).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(text()).not.toMatch(/Nadia Khan|Waiting|Nothing right now|Unable|\$/);
    expect(within(screen.getByTestId('header')).getByRole('button', { name: 'New estimate' })).toBeEnabled();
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
    expect(screen.getByText(late === 'money' ? 'Unable to load what you are owed' : 'Unable to load your estimates')).toBeInTheDocument();
    expect(rowsUnder('Waiting on you')).toEqual(late === 'money' ? ['Nadia Khan', 'Iris Lam'] : ['Omar Farouk']);
  });

  it.each([
    ['money', 'a new account', { hasEstimates: false, approved: none, drafts: none, waiting: none }, 'Make your first estimate'],
    ['estimates', 'a new account', { hasEstimates: false, approved: none, drafts: none, waiting: none }, 'Make your first estimate'],
    ['money', 'an account with estimates only', papers(), 'Nothing right now'],
    ['estimates', 'an account with estimates only', papers(), 'Nothing right now'],
  ] as const)('%s first, %s: says neither before it knows which', async (first, _who, estimateAnswer, expected) => {
    const either = /Make your first|Nothing right now/;
    const money = hold<MoneyDesk>(fixture.money);
    const estimates = hold<EstimateDesk>(fixture.estimates);
    show();
    const said = new Set<string>();
    const observer = new MutationObserver(() => { const now = text().match(either)?.[0]; if (now) said.add(now); });
    observer.observe(document.body, { childList: true, subtree: true });
    const answers = [() => money.give(newAccount), () => estimates.give(estimateAnswer as EstimateDesk)];
    if (first === 'estimates') answers.reverse();
    answers[0]();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(text()).not.toMatch(either);
    expect(screen.getByText('Loading')).toBeInTheDocument();
    answers[1]();
    await loaded();
    observer.disconnect();
    expect(text()).toContain(expected);
    expect([...said]).toEqual([expected.match(either)![0]]);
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
    await userEvent.click(screen.getByRole('button', { name: 'Show 14 more' }));
    expect(rowsUnder('Waiting on you').slice(0, 5)).toEqual(['Approved 0', 'Approved 1', 'Approved 2', 'Approved 3', 'Approved 4']);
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
    expect(text()).not.toMatch(/\$|Nothing right now|Make your first/);
  });

  it('keeps the estimates when the invoices fail', async () => {
    fixture.money.mockRejectedValue(failed);
    show();
    await loaded();
    expect(screen.getByText('Unable to load what you are owed')).toBeInTheDocument();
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
    fixture.money.mockResolvedValue(desk({ hasInvoices: false, totals: [], debtors: [], returnedEmails: [], drafts: none }));
    fixture.estimates.mockRejectedValue(failed);
    show();
    await loaded();
    expect(screen.getByText('Unable to load your estimates')).toBeInTheDocument();
    expect(text()).not.toContain('Make your first');
  });

  it('says it once when both fail, and work can still be started', async () => {
    fixture.money.mockRejectedValue(failed);
    fixture.estimates.mockRejectedValue(failed);
    show();
    await loaded();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(text()).not.toMatch(/Owed to you|\$/);
    expect(within(screen.getByTestId('header')).getByRole('button', { name: 'New estimate' })).toBeInTheDocument();
  });

  it('takes the old figures away when they can\'t be confirmed any more', async () => {
    fixture.invoice.mockResolvedValue({ id: 9, invoice_number: 'INV-9', customer_email: 'tom@example.test' });
    fixture.send.mockResolvedValue({ emailSent: true });
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Remind Tom Becker about INV-9' }));
    fixture.money.mockRejectedValue(failed);
    await userEvent.click(await screen.findByRole('button', { name: 'Send it' }));
    expect(await screen.findByText('Unable to load what you are owed')).toBeInTheDocument();
    expect(text()).not.toContain('$5,330.00');
  });
});

describe('who sees what', () => {
  const empty = () => {
    fixture.money.mockResolvedValue(desk({ hasInvoices: false, totals: [], debtors: [], returnedEmails: [], drafts: none }));
    fixture.estimates.mockResolvedValue({ hasEstimates: false, approved: none, drafts: none, waiting: none });
  };

  it('starts a new account with its first estimate', async () => {
    empty();
    show();
    const start = within((await screen.findByRole('heading', { name: 'Make your first estimate' })).closest('section')!);
    expect(start.getByRole('link', { name: 'Bring your customers from a file' })).toHaveAttribute('href', '/contacts');
    expect(text()).not.toMatch(/Owed to you|\$/);
    await userEvent.click(start.getByRole('button', { name: 'New estimate' }));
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
    expect(text()).not.toMatch(/Make your first|Waiting for a yes/);
    await userEvent.click(waiting.getByRole('link', { name: 'Check and send, Iris Lam' }));
    await waitFor(() => expect(page()).toHaveTextContent('/estimates/70'));
  });

  it('counts the estimates that were not sent, and shows the rest of them in place', async () => {
    const all = Array.from({ length: 12 }, (_, index) => paper(200 + index, `Draft ${index}`));
    fixture.estimates.mockImplementation(async (_organization: number, limit: number) => papers({ drafts: { total: 12, rows: all.slice(0, limit) } }));
    show();
    const more = await screen.findByRole('button', { name: 'Show 9 more' });
    expect(screen.getAllByRole('link', { name: /^Draft/ })).toHaveLength(3);
    await userEvent.click(more);
    await waitFor(() => expect(screen.getAllByRole('link', { name: /^Draft/ })).toHaveLength(12));
    expect(screen.queryByRole('button', { name: /^Show/ })).toBeNull();
  });

  it('starts a new account without estimates with its first invoice', async () => {
    empty();
    fixture.closed = new Set(['/estimates']);
    show();
    expect(await screen.findByRole('heading', { name: 'Make your first invoice' })).toBeInTheDocument();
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

  it.each([['a read-only member', () => { fixture.organization.organization.role = 'viewer'; }], ['an ended trial', () => { fixture.lapsed = true; }]])(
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

  it('goes to the contacts where there are no invoices', async () => {
    fixture.closed = new Set(['/invoices']);
    show();
    await waitFor(() => expect(page()).toHaveTextContent('/contacts'));
    expect(fixture.money).not.toHaveBeenCalled();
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
