import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Invoice, InvoiceEmailReturn } from '@/services/invoicesApi';
import { SendInvoiceModal, type SendMode } from './SendInvoiceModal';

vi.mock('@/hooks/useOrganization', () => ({ useOrganization: () => ({ organizationId: 7 }) }));
vi.mock('@/contexts/launch-access', () => ({ useLaunch: () => ({ has: () => false }) }));
vi.mock('./InvoiceEmailPreview', () => ({ InvoiceEmailPreview: () => null }));
vi.mock('../hooks/usePaymentLinkAvailability', () => ({
  usePaymentLinkAvailability: () => ({ paymentLinksAvailable: false, checkingPaymentLinks: false, paymentLinkCheckFailed: false }),
}));

const open = (mode: SendMode, dueDate: string, more: { emailReturn?: InvoiceEmailReturn; contactEmail?: string; invoice?: Invoice } = {}) => {
  const onSend = vi.fn();
  render(<MemoryRouter><SendInvoiceModal open onOpenChange={vi.fn()} onSend={onSend} sending={false} mode={mode}
    invoiceNumber="INV-00012" customerName="Dana Reyes" customerEmail="dana@example.com"
    total={500} amountDue={320} currency="EUR" dueDate={dueDate} senderName="Alder Studio" {...more} /></MemoryRouter>);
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

  it.each([
    ['2026-12-23', 'is overdue'],
    ['2026-12-22', 'is due December 22, 2026'],
    ['2026-12-21', 'is due December 22, 2026'],
  ])('asks the date of the business, not of this device: on %s there it %s', (asOfDate, says) => {
    open('reminder', '2026-12-22', { invoice: { as_of_date: asOfDate } as Invoice });
    expect(screen.getByLabelText('Subject')).toHaveValue(`Reminder: invoice INV-00012 ${says}`);
  });

  it('keeps the first invoice email as it was', () => {
    open('send', '2026-12-31');
    expect(screen.getByLabelText('Subject')).toHaveValue('Your invoice');
    expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toContain('Please find your invoice for €500.00 attached.');
    expect(screen.getByRole('button', { name: 'Send invoice' })).toBeEnabled();
  });

  describe('after an email came back', () => {
    const returned: InvoiceEmailReturn = {
      to: 'dana@example.com', addresses: ['dana@example.com'], cause: 'address', at: '2026-12-12T15:00:00Z', reached_customer: false, arrived_before: false,
    };

    it('opens with the address ready to change, and sends a late invoice to the new one', async () => {
      const onSend = open('resend', '2026-12-10', { emailReturn: returned, contactEmail: 'Dana@example.com' });
      const to = screen.getByLabelText('To');
      expect(to).toHaveValue('dana@example.com');
      expect(screen.getByText('Enter another address to send it.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Resend invoice' })).toBeDisabled();

      await userEvent.clear(to);
      await userEvent.type(to, 'dana.reyes@example.com');
      expect(screen.getByText('Saved on this invoice and on the contact when you send.')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Resend invoice' }));
      expect(onSend).toHaveBeenCalledWith(expect.objectContaining({ customerEmail: 'dana.reyes@example.com' }));
    });

    it('does not promise to change a contact that has another address', async () => {
      open('resend', '2026-12-10', { emailReturn: returned, contactEmail: 'office@example.com' });
      await userEvent.type(screen.getByLabelText('To'), '.au');
      expect(screen.getByText('Saved on this invoice when you send.')).toBeInTheDocument();
    });

    it('lets the same address go again when it may be right', async () => {
      const onSend = open('resend', '2026-12-31', { emailReturn: { ...returned, cause: 'temporary' } });
      await userEvent.click(screen.getByRole('button', { name: 'Resend invoice' }));
      expect(onSend.mock.calls[0][0]).not.toHaveProperty('customerEmail');
    });

    it('leaves the address as it is when only a copy came back', () => {
      open('resend', '2026-12-31', { emailReturn: { ...returned, addresses: ['books@example.com'], reached_customer: true } });
      expect(screen.queryByLabelText('To')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Resend invoice' })).toBeEnabled();
    });
  });
});
