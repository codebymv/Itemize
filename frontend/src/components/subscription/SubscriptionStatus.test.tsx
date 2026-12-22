import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SubscriptionStatus } from './SubscriptionStatus';

const { state } = vi.hoisted(() => ({ state: {
  isTrialing: false, isLapsed: false, isPastDue: false,
  planName: 'starter', isLoading: false,
  subscription: { status: 'active', billingPeriod: 'yearly', cancelAtPeriodEnd: false,
    currentPeriod: { end: '2027-09-12T12:00:00Z' },
    graceEndsAt: null as string | null, trial: null as { endsAt: string } | null },
} }));
vi.mock('@/contexts/SubscriptionContext', () => ({ useSubscriptionState: () => state }));
vi.mock('@/pages/settings/components/useManageSubscription', () => ({
  useManageSubscription: () => ({ available: false }),
}));

describe('SubscriptionStatus billing terms', () => {
  it('shows the actual annual billing period', () => {
    state.subscription.cancelAtPeriodEnd = false;
    render(<SubscriptionStatus />);
    expect(screen.getByText('$290/year')).toBeInTheDocument();
    expect(screen.queryByText('$29/month')).not.toBeInTheDocument();
    expect(screen.getByText(/Renews on/)).toBeInTheDocument();
  });
  it('does not promise renewal when cancellation is scheduled', () => {
    state.subscription.cancelAtPeriodEnd = true;
    render(<SubscriptionStatus />);
    expect(screen.getByText(/Access ends on/)).toBeInTheDocument();
    expect(screen.queryByText(/Renews on/)).not.toBeInTheDocument();
  });

  it.each([
    ['a failed payment with time left', { isPastDue: true }, { status: 'past_due', graceEndsAt: '2027-01-08T12:00:00Z' },
      'Payment failed', /Update your card by Jan 8, 2027 to keep your plan/],
    ['a failed payment after the grace period', { isPastDue: true, isLapsed: true }, { status: 'past_due', graceEndsAt: '2026-01-08T12:00:00Z' },
      'Payment failed', /Update your card to turn your plan back on/],
    ['a live trial', { isTrialing: true }, { status: 'trialing', trial: { endsAt: '2027-01-08T12:00:00Z' } }, 'Trial active', /Trial ends on Jan 8, 2027/],
    ['an ended trial', { isLapsed: true }, { status: 'trialing', trial: { endsAt: '2026-01-08T12:00:00Z' } }, 'Trial ended', /Your trial ended on Jan 8, 2026/],
    ['a cancelled plan', { isLapsed: true }, { status: 'canceled' }, 'Plan ended', /Nothing was deleted/],
  ])('explains %s and promises no renewal', (_name, flags, subscription, badge, text) => {
    const before = { ...state, subscription: { ...state.subscription } };
    Object.assign(state, { isTrialing: false, isLapsed: false, isPastDue: false }, flags);
    Object.assign(state.subscription, { cancelAtPeriodEnd: false }, subscription);
    render(<SubscriptionStatus />);
    expect(screen.getByText(badge)).toBeInTheDocument();
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.queryByText(/Renews on/)).not.toBeInTheDocument();
    Object.assign(state, before);
  });
});
