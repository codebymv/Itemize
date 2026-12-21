import { renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { SubscriptionProvider, useSubscriptionState } from './SubscriptionContext';

const mocks = vi.hoisted(() => ({ org: 1, getPlans: vi.fn(), getUsageStats: vi.fn() }));
vi.mock('./organization-context', () => ({ useOrganizationContext: () => ({ organizationId: mocks.org }) }));
vi.mock('./AuthContext', () => ({ isPublicAuthSkipPath: () => false }));
vi.mock('@/hooks/useBillingSessionNavigation', () => ({ useBillingSessionNavigation: () => ({}) }));
vi.mock('../services/billingApi', () => ({ billingApi: mocks }));
vi.mock('@/hooks/useOrganizationBootstrap', () => ({
  useOrganizationBootstrap: () => mocks.org === 2 ? { isLoading: true } : {
    isLoading: false, data: { billingStatus: mocks.org === 1
      ? { subscription_status: 'active', plan: 'pro' }
      : { subscription_status: 'none', plan: 'free' } },
  },
}));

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
