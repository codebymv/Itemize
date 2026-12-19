import type { ReactNode } from 'react';
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LaunchContext, projectAccess } from '@/contexts/launch-access';
import { useListMentionContext } from './useListMentionContext';

const navigate = vi.hoisted(() => vi.fn());

vi.mock('react-router-dom', () => ({ useNavigate: () => navigate }));
vi.mock('@/contexts/SubscriptionContext', () => ({
  useSubscription: () => ({ hasFeature: () => true }),
}));
vi.mock('@/hooks/useOrganization', () => ({
  useOrganization: () => ({ organizationId: 9 }),
}));

const workspace = (...tools: string[]) => ({ children }: { children: ReactNode }) => (
  <LaunchContext.Provider value={projectAccess(tools)}>{children}</LaunchContext.Provider>
);

const sigils = (...tools: string[]) =>
  renderHook(() => useListMentionContext(null), { wrapper: workspace(...tools) }).result.current.triggers;

describe('useListMentionContext', () => {
  it('offers every sigil in an unrestricted workspace', () => {
    expect(sigils('legacy')).toEqual(['@', '$', '/', '#']);
    expect(renderHook(() => useListMentionContext(null)).result.current.triggers).toEqual(['@', '$', '/', '#']);
  });

  it('keeps document and frame sigils as plain text without the workspace extras', () => {
    expect(sigils('private', 'settings', 'export', 'crm', 'estimates', 'invoices', 'manualPayments')).toEqual(['@', '/']);
  });

  it('keeps the client sigil as plain text when clients are not offered', () => {
    expect(sigils('private', 'workspaceExtras')).toEqual(['$', '/', '#']);
  });

  it('keeps the same context between renders while the workspace is unchanged', () => {
    const { result, rerender } = renderHook(() => useListMentionContext(4), { wrapper: workspace('private', 'crm') });
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
  });
});
