import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { recordPayment } from '@/services/invoicesApi';
import type { PaidInvoice } from '../components/RecordPaymentModal';
import { useRecordPayment } from './useRecordPayment';

const toast = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));
vi.mock('@/services/invoicesApi', () => ({ recordPayment: vi.fn() }));

const invoice: PaidInvoice = { id: 6, invoice_number: 'INV-1026', customer_name: 'Dana Reyes', total: 1960, amount_paid: 850, amount_refunded: 50, amount_due: 1060, currency: 'USD' };
const onChanged = vi.fn();
/** What this device keeps. */
const kept = new Map<string, string>();
function Page({ workspace = 3, asked = invoice }: { workspace?: number; asked?: PaidInvoice }) {
  const { open, paymentWindow } = useRecordPayment(workspace, onChanged);
  return <><button onClick={() => open(asked)}>Open</button>{paymentWindow}</>;
}
const press = (name: string | RegExp) => userEvent.click(screen.getByRole('button', { name }));
const method = () => screen.getByRole('combobox', { name: 'Payment Method *' });
const payByCheck = async () => {
  await userEvent.click(method());
  await userEvent.click(await screen.findByRole('option', { name: 'Check' }));
};

// The browser parts of the list of methods that jsdom leaves out.
beforeAll(() => { Object.assign(Element.prototype, { hasPointerCapture: () => false, scrollIntoView: () => undefined }); });

beforeEach(() => {
  vi.resetAllMocks();
  kept.clear();
  vi.mocked(localStorage.getItem).mockImplementation((key) => kept.get(key) ?? null);
  vi.mocked(localStorage.setItem).mockImplementation((key, value) => { kept.set(key, value); });
  vi.mocked(recordPayment).mockResolvedValue(undefined as never);
});

it('starts with everything that is owed and names the invoice and the customer', async () => {
  render(<Page />);
  await press('Open');
  expect(screen.getByRole('dialog', { name: 'Record payment' })).toHaveAccessibleDescription('INV-1026 · Dana Reyes');
  expect(screen.getByLabelText('Payment Amount *')).toHaveValue(1060);
  // What went back since was paid too, and isn't owed again.
  expect(screen.getByText('-$900.00')).toBeInTheDocument();
  expect(screen.getByText('This will mark the invoice as fully paid')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Payment Amount *'), { target: { value: '1100' } });
  expect(screen.getByText('That is $40.00 more than is owed')).toBeInTheDocument();
});

it('records it once when pressed twice, and remembers how it was paid', async () => {
  const { unmount } = render(<Page />);
  await press('Open');
  expect(method()).toHaveTextContent('Cash');
  await payByCheck();
  await userEvent.dblClick(screen.getByRole('button', { name: 'Record $1,060.00' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(recordPayment).toHaveBeenCalledTimes(1);
  expect(recordPayment).toHaveBeenCalledWith(6, expect.objectContaining({ amount: 1060, payment_method: 'check' }), 3, expect.any(String));
  expect(onChanged).toHaveBeenCalledTimes(1);
  await press('Open');
  expect(method()).toHaveTextContent('Check');
  unmount();
  // Another business is paid in its own way.
  render(<Page workspace={4} />);
  await press('Open');
  expect(method()).toHaveTextContent('Cash');
});

it('keeps what was typed when it fails, and tries the same payment again', async () => {
  vi.mocked(recordPayment).mockRejectedValueOnce(new Error('No connection'));
  render(<Page />);
  await press('Open');
  await payByCheck();
  await userEvent.type(screen.getByLabelText('Reference / Notes (Optional)'), 'No. 2041');
  await press('Record $1,060.00');
  await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ description: 'No connection', variant: 'destructive' })));
  // Only the answer may have been lost, so the page behind is read again.
  expect(onChanged).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText('Reference / Notes (Optional)')).toHaveValue('No. 2041');
  await press('Record $1,060.00');
  await waitFor(() => expect(recordPayment).toHaveBeenCalledTimes(2));
  const [first, second] = vi.mocked(recordPayment).mock.calls;
  expect(second).toEqual(first);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  // The same sum once more is another payment.
  await press('Open');
  await press('Record $1,060.00');
  await waitFor(() => expect(recordPayment).toHaveBeenCalledTimes(3));
  expect(vi.mocked(recordPayment).mock.calls[2][3]).not.toBe(first[3]);
});

it('starts with cash when what this device remembers means nothing', async () => {
  kept.set('itemize_payment_method_3', 'shells');
  render(<Page asked={{ ...invoice, customer_name: undefined, currency: 'EUR' }} />);
  await press('Open');
  expect(method()).toHaveTextContent('Cash');
  expect(screen.getByRole('dialog')).toHaveAccessibleDescription('INV-1026');
  expect(screen.getByRole('button', { name: 'Record €1,060.00' })).toBeEnabled();
});
