import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PaymentLinkModal } from './PaymentLinkModal';

vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));

const show = (url: string) => render(
  <PaymentLinkModal
    open
    onOpenChange={vi.fn()}
    invoiceNumber="INV-1042"
    invoiceTotal={552}
    amountDue={552}
    customerName="Dana Reyes"
    dueDate="2026-12-20"
    onGenerateLink={async () => ({ url })}
  />,
);

describe('PaymentLinkModal', () => {
  it('says that a link to our own page keeps up with the invoice', async () => {
    show('https://itemize.test/pay/private-token');
    expect(await screen.findByDisplayValue('https://itemize.test/pay/private-token')).toBeInTheDocument();
    expect(screen.getByText(/a page with the amount due at that moment/)).toBeInTheDocument();
  });

  it.each(['https://checkout.stripe.com/c/pay/cs_1', 'https://checkout.stripe.com/pay/cs_1'])(
    "does not say so of Stripe's own page: %s", async (url) => {
      show(url);
      expect(await screen.findByDisplayValue(url)).toBeInTheDocument();
      expect(screen.getByText('Your customer pays by card through Stripe.')).toBeInTheDocument();
      expect(screen.queryByText(/amount due at that moment/)).not.toBeInTheDocument();
    });
});
