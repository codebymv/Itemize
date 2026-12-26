import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  DASHBOARD_SIGNAL_IDS,
  DEFAULT_DASHBOARD_SIGNAL_IDS,
  STARTER_DASHBOARD_SIGNAL_IDS,
  type DashboardSignalId,
} from '../signals/dashboardSignalCatalog';
import { dashboardSignalStorageKey, useDashboardSignalPins } from './useDashboardSignalPins';

const pins = (offered: readonly DashboardSignalId[]) => renderHook(() => useDashboardSignalPins({ organizationId: 4, userId: 'lena', offered }));
const save = (ids: string[]) => localStorage.setItem(dashboardSignalStorageKey(4, 'lena'), JSON.stringify(ids));

describe('the signals a workspace is shown', () => {
  beforeEach(() => {
    // The shared setup has a storage that keeps nothing.
    const kept = new Map<string, string>();
    vi.mocked(localStorage.getItem).mockImplementation((key) => kept.get(key) ?? null);
    vi.mocked(localStorage.setItem).mockImplementation((key, value) => { kept.set(key, value); });
  });

  it('are the same as before for an account that has everything', () => {
    expect(pins(DASHBOARD_SIGNAL_IDS).result.current.pinnedSignalIds).toEqual(DEFAULT_DASHBOARD_SIGNAL_IDS);
    save(['deals-open', 'revenue-net']);
    expect(pins(DASHBOARD_SIGNAL_IDS).result.current.pinnedSignalIds).toEqual(['deals-open', 'revenue-net']);
  });

  it('start with ones that mean something in a new account', () => {
    const { result } = pins(STARTER_DASHBOARD_SIGNAL_IDS);
    expect(result.current.pinnedSignalIds).toEqual(STARTER_DASHBOARD_SIGNAL_IDS);
    act(() => result.current.savePinnedSignalIds(['invoices-pending', 'revenue-net']));
    expect(result.current.pinnedSignalIds).toEqual(['invoices-pending', 'revenue-net']);
    expect(pins(STARTER_DASHBOARD_SIGNAL_IDS).result.current.pinnedSignalIds).toEqual(['invoices-pending', 'revenue-net']);
  });

  it('leave out a pin the workspace doesn\'t have, without a hole and without an empty card', () => {
    save(['deals-open', 'revenue-net']);
    expect(pins(STARTER_DASHBOARD_SIGNAL_IDS).result.current.pinnedSignalIds).toEqual(['revenue-net']);
    save(['deals-open', 'signatures-awaiting']);
    expect(pins(STARTER_DASHBOARD_SIGNAL_IDS).result.current.pinnedSignalIds).toEqual(STARTER_DASHBOARD_SIGNAL_IDS);
  });
});
