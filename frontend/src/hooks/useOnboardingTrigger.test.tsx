import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SubscriptionStateContext from '@/contexts/SubscriptionContext';
import { useOnboardingTrigger, useRouteOnboarding } from './useOnboardingTrigger';

vi.mock('@/contexts/AuthContext', () => ({ useAuthState: () => ({ isAuthenticated: true }) }));
vi.mock('@/contexts/OnboardingContext', () => {
  const onboarding = { shouldShowOnboarding: () => true, markAsSeen: vi.fn(), dismissOnboarding: vi.fn(), loading: false };
  return { useOnboarding: () => onboarding };
});

const within = (isLapsed: boolean) => ({ children }: { children: ReactNode }) => (
  <MemoryRouter initialEntries={['/invoices']}>
    <SubscriptionStateContext.Provider value={{ isLapsed } as never}>{children}</SubscriptionStateContext.Provider>
  </MemoryRouter>
);

describe('feature tours', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it.each([
    ['a named feature', () => useOnboardingTrigger('invoices')],
    ['the current route', () => useRouteOnboarding()],
  ])('introduce %s to a working plan and stay away once it has ended', (_name, hook) => {
    const active = renderHook(hook, { wrapper: within(false) });
    act(() => { vi.advanceTimersByTime(600); });
    expect(active.result.current.showModal).toBe(true);

    const ended = renderHook(hook, { wrapper: within(true) });
    act(() => { vi.advanceTimersByTime(600); });
    expect(ended.result.current.showModal).toBe(false);
  });
});
