import { renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { SubscriptionProvider, useSubscriptionState } from './SubscriptionContext';

const mocks = vi.hoisted(() => ({
  org: 1, role: 'owner', billing: undefined as Record<string, unknown> | undefined, getPlans: vi.fn(), getUsageStats: vi.fn(),
}));
vi.mock('./organization-context', () => ({
  useOrganizationContext: () => ({ organizationId: mocks.org, organization: { role: mocks.role } }),
}));
vi.mock('./AuthContext', () => ({ isPublicAuthSkipPath: () => false }));
vi.mock('@/hooks/useBillingSessionNavigation', () => ({ useBillingSessionNavigation: () => ({}) }));
vi.mock('../services/billingApi', () => ({ billingApi: mocks }));
vi.mock('@/hooks/useOrganizationBootstrap', () => ({
  useOrganizationBootstrap: () => mocks.org === 2 ? { isLoading: true } : {
    isLoading: false, data: { billingStatus: mocks.billing ?? (mocks.org === 1
      ? { subscription_status: 'active', plan: 'pro' }
      : { subscription_status: 'none', plan: 'free' }) },
  },
}));

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>
    <MemoryRouter><SubscriptionProvider isAuthenticated>{children}</SubscriptionProvider></MemoryRouter>
  </QueryClientProvider>
);
const later = () => new Date(Date.now() + 86_400_000).toISOString();
const earlier = () => new Date(Date.now() - 86_400_000).toISOString();

afterEach(() => {
  mocks.org = 1;
  mocks.role = 'owner';
  mocks.billing = undefined;
});

it.each([
  ['a paid plan', { subscription_status: 'active' }, { isSubscribed: true, isPastDue: false, isLapsed: false }],
  ['a failed payment in its grace period', { subscription_status: 'past_due', grace_ends_at: later() }, { isSubscribed: true, isPastDue: true, isLapsed: false }],
  ['a failed payment after it', { subscription_status: 'past_due', grace_ends_at: earlier() }, { isSubscribed: false, isPastDue: true, isLapsed: true }],
  ['a live trial', { subscription_status: 'trialing', trial_ends_at: later() }, { isSubscribed: true, isPastDue: false, isLapsed: false }],
  ['an ended trial', { subscription_status: 'trialing', trial_ends_at: earlier() }, { isSubscribed: false, isPastDue: false, isLapsed: true }],
  ['a cancelled plan', { subscription_status: 'canceled', plan: 'free' }, { isSubscribed: false, isPastDue: false, isLapsed: true }],
  ['no plan yet', { subscription_status: 'none', plan: 'free' }, { isSubscribed: false, isPastDue: false, isLapsed: false }],
])('reads the standing of %s', (_name, billing, expected) => {
  mocks.billing = { plan: 'starter', ...billing };
  expect(renderHook(useSubscriptionState, { wrapper }).result.current).toMatchObject(expected);
});

it('offers the billing portal to the owner of an organization that has bought a plan', () => {
  const canManage = () => renderHook(useSubscriptionState, { wrapper }).result.current.canManageBilling;
  for (const subscription_status of ['active', 'past_due', 'unpaid', 'canceled']) {
    mocks.billing = { plan: 'starter', subscription_status, stripe_customer_id: 'cus_unit' };
    expect(canManage(), subscription_status).toBe(true);
  }
  mocks.role = 'admin';
  expect(canManage()).toBe(false);
  mocks.role = 'owner';
  // A trial has no card, and a plan granted by hand has no Stripe customer.
  mocks.billing = { plan: 'starter', subscription_status: 'trialing', trial_ends_at: later(), stripe_customer_id: 'cus_unit' };
  expect(canManage()).toBe(false);
  mocks.billing = { plan: 'starter', subscription_status: 'active', stripe_customer_id: null };
  expect(canManage()).toBe(false);
});

it('derives access only from this workspace without ancillary plan and usage requests', () => {
  const client = new QueryClient();
  const { result, rerender } = renderHook(useSubscriptionState, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>
        <MemoryRouter><SubscriptionProvider isAuthenticated>{children}</SubscriptionProvider></MemoryRouter>
      </QueryClientProvider>
    ),
  });
  expect(result.current.isSubscribed).toBe(true);
  mocks.org = 2;
  rerender();
  expect(result.current).toMatchObject({ isLoading: true, subscription: null, isSubscribed: false });
  mocks.org = 3;
  rerender();
  expect(result.current).toMatchObject({ isLoading: false, isSubscribed: false });
  expect(mocks.getPlans).not.toHaveBeenCalled();
  expect(mocks.getUsageStats).not.toHaveBeenCalled();
});
