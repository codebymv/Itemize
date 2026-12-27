import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LaunchContext, projectAccess } from '@/contexts/launch-access';
import type { PaymentSettings } from '@/services/invoicesApi';
import { PaymentSettingsForm } from './PaymentSettingsForm';

const settings: PaymentSettings = {
  stripe_connected: false,
  invoice_prefix: 'INV-',
  next_invoice_number: 4,
  default_payment_terms: 30,
  default_tax_rate: 0,
  default_currency: 'USD',
};

function renderForm(capabilities: string[], overrides: Partial<PaymentSettings> = {}, stripe: { onConnectStripe?: () => void; onDisconnectStripe?: () => void } = {}) {
  render(
    <LaunchContext.Provider value={projectAccess(capabilities)}>
      <PaymentSettingsForm
        settings={{ ...settings, ...overrides }}
        taxRateInput=""
        updateField={vi.fn()}
        setTaxRateInput={vi.fn()}
        {...stripe}
      >
        <section><h2>Business Profiles</h2></section>
      </PaymentSettingsForm>
    </LaunchContext.Provider>,
  );
  return screen.getAllByRole('heading').map((heading) => heading.textContent);
}

function expectEveryFieldOnce() {
  for (const label of [
    'Invoice Prefix', 'Next Invoice Number', 'Default Payment Due', 'Default Notes',
    'Default Terms & Conditions', 'Default Tax Rate (%)', 'Default Currency',
  ]) expect(screen.getByLabelText(label)).toBeInTheDocument();
}

describe('PaymentSettingsForm', () => {
  it('pairs invoice settings with tax and online payments when Stripe is offered', () => {
    expect(renderForm(['legacy'])).toEqual(['Invoice Settings', 'Tax Settings', 'Online Payments', 'Stripe', 'Business Profiles']);
    expectEveryFieldOnce();
  });

  it('balances the columns with notes and terms when Stripe is not offered', () => {
    expect(renderForm(['private', 'invoices'])).toEqual(['Invoice Settings', 'Tax Settings', 'Notes & Terms', 'Business Profiles']);
    expectEveryFieldOnce();
  });

  it('keeps a connected account visible after Stripe stops being offered', () => {
    expect(renderForm(['private', 'invoices'], { stripe_connected: true })).toContain('Online Payments');
  });

  it('tells an account the owner disconnected from one that is still being set up', () => {
    const account = { stripe_account_id: 'acct_123' };
    renderForm(['legacy'], account, { onConnectStripe: vi.fn() });
    expect(screen.getByText('Setup in progress')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue setup' })).toBeInTheDocument();
    cleanup();

    renderForm(['legacy'], { ...account, stripe_disconnected_at: '2026-12-27T18:00:00.000Z' }, { onConnectStripe: vi.fn() });
    expect(screen.getByText(/^Disconnected \d/)).toBeInTheDocument();
    expect(screen.queryByText('Setup in progress')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Connect' })).toBeInTheDocument();
  });

  it('says what stops before it disconnects', () => {
    const disconnect = vi.fn();
    renderForm(['legacy'], { stripe_connected: true }, { onConnectStripe: vi.fn(), onDisconnectStripe: disconnect });
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Clients can no longer pay your invoices by card, including the ones you already sent. Payments you already received stay. You can reconnect it later.');
    expect(disconnect).not.toHaveBeenCalled();
  });

  it('offers the Stripe buttons to the owner and tells everybody else whose they are', () => {
    renderForm(['legacy'], { stripe_connected: true }, { onConnectStripe: vi.fn(), onDisconnectStripe: vi.fn() });
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(['Disconnect', 'Reconnect']);
    expect(screen.queryByText(/Only the workspace owner/)).not.toBeInTheDocument();
    cleanup();

    renderForm(['legacy'], { stripe_connected: true });
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByText('Connected')).toBeInTheDocument();
    expect(screen.getByText('Only the workspace owner can change this')).toBeInTheDocument();
  });

  it('always gives business profiles their own row of the grid', () => {
    renderForm(['private', 'invoices']);
    const row = screen.getByRole('heading', { name: 'Business Profiles' }).closest('section')!;
    expect(row.parentElement).toHaveClass('grid');
    expect(row.parentElement!.lastElementChild).toBe(row);
    expect(row.parentElement!.childElementCount % 2).toBe(1);
  });
});
