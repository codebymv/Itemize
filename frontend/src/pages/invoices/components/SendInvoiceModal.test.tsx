import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SendInvoiceModal, type SendMode } from './SendInvoiceModal';

vi.mock('@/hooks/useOrganization', () => ({ useOrganization: () => ({ organizationId: 7 }) }));
vi.mock('@/contexts/launch-access', () => ({ useLaunch: () => ({ has: () => false }) }));
vi.mock('./InvoiceEmailPreview', () => ({ InvoiceEmailPreview: () => null }));
vi.mock('../hooks/usePaymentLinkAvailability', () => ({
  usePaymentLinkAvailability: () => ({ paymentLinksAvailable: false, checkingPaymentLinks: false, paymentLinkCheckFailed: false }),
}));

const open = (mode: SendMode, dueDate: string) => {
  const onSend = vi.fn();
  render(<MemoryRouter><SendInvoiceModal open onOpenChange={vi.fn()} onSend={onSend} sending={false} mode={mode}
    invoiceNumber="INV-00012" customerName="Dana Reyes" customerEmail="dana@example.com"
    total={500} amountDue={320} currency="EUR" dueDate={dueDate} senderName="Alder Studio" /></MemoryRouter>);
  return onSend;
};

describe('SendInvoiceModal', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-22T12:00:00') }));
  afterEach(() => vi.useRealTimers());

  it('writes a reminder for what is still owed once the invoice is overdue', async () => {
    const onSend = open('reminder', '2026-12-10');
    expect(screen.getByRole('dialog', { name: 'Send reminder' })).toBeInTheDocument();
    expect(screen.getByLabelText('Subject')).toHaveValue('Reminder: invoice INV-00012 is overdue');
    const message = (screen.getByLabelText('Message') as HTMLTextAreaElement).value;
    expect(message).toContain('€320.00 is still owed on invoice INV-00012. Payment was due by December 10, 2026.');
    expect(message).toContain('Alder Studio');
    await userEvent.click(screen.getByRole('button', { name: 'Send reminder' }));
    expect(onSend).toHaveBeenCalledWith(expect.objectContaining({ subject: 'Reminder: invoice INV-00012 is overdue' }));
  });

  it('does not call an invoice overdue on or before its due date', () => {
    open('reminder', '2026-12-22');
    expect(screen.getByLabelText('Subject')).toHaveValue('Reminder: invoice INV-00012 is due December 22, 2026');
  });

  it('keeps the first invoice email as it was', () => {
    open('send', '2026-12-31');
    expect(screen.getByLabelText('Subject')).toHaveValue('Your invoice');
    expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toContain('Please find your invoice for €500.00 attached.');
    expect(screen.getByRole('button', { name: 'Send invoice' })).toBeEnabled();
  });
});
