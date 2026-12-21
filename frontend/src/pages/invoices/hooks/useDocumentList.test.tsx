import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { graphqlRequest } from '@/services/graphqlClient';
import { useDocumentList } from './useDocumentList';

vi.mock('@/services/graphqlClient', () => ({ graphqlRequest: vi.fn() }));
beforeEach(() => {
    vi.mocked(graphqlRequest).mockReset().mockResolvedValue({
        summary: [{ status: 'overdue', count: 1, currency: 'USD', amount: '125.00' }],
    });
});

function page(number: number, id: string, last = 2) {
    return { rows: [id], pagination: { page: number, limit: 50, totalPages: last, total: last * 50 } };
}

function setup(load: (params: { page: number; status: string; search?: string }, org: number) => Promise<ReturnType<typeof page>>,
    preview = async (id: number) => String(id)) {
    const client = new QueryClient();
    return renderHook((org: number) => useDocumentList('invoices', org, load, preview), {
        initialProps: 1,
        wrapper: ({ children }: { children: ReactNode }) => (
            <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
    });
}

it('paginates and resets search and status without refetching the workspace totals', async () => {
    const load = vi.fn(async (p: { page: number }) => page(p.page, 'row-' + p.page));
    const { result } = setup(load);
    await waitFor(() => expect(result.current.rows).toEqual(['row-1']));
    act(() => result.current.setPage(2));
    await waitFor(() => expect(result.current.rows).toEqual(['row-2']));
    act(() => result.current.setActiveTab('unpaid'));
    await waitFor(() => expect(result.current.pagination?.page).toBe(1));
    act(() => result.current.setSearchQuery('  PAGE-1  '));
    await waitFor(() => expect(load).toHaveBeenLastCalledWith({ page: 1, status: 'unpaid', search: 'PAGE-1' }, 1));
    expect(result.current.summary[0].amount).toBe('125.00');
    expect(graphqlRequest).toHaveBeenCalledTimes(1);
});

it('discards a late response after a workspace change', async () => {
    let release!: (data: ReturnType<typeof page>) => void;
    const held = new Promise<ReturnType<typeof page>>(resolve => { release = resolve; });
    const { result, rerender } = setup(async (_, org) => org === 1 ? held : page(1, 'new'));
    rerender(2);
    await waitFor(() => expect(result.current.rows).toEqual(['new']));
    await act(async () => { release(page(1, 'old')); await held; });
    expect(result.current.rows).toEqual(['new']);
    expect(graphqlRequest).toHaveBeenLastCalledWith(expect.any(String), {}, 2);
});

it('moves back from a page emptied by a deletion and refreshes the summary', async () => {
    let last = 2;
    const { result } = setup(async ({ page: n }) => page(n, 'row-' + n, last));
    act(() => result.current.setPage(2));
    await waitFor(() => expect(result.current.pagination?.page).toBe(2));
    last = 1;
    await act(async () => result.current.refresh());
    await waitFor(() => expect(result.current.pagination?.page).toBe(1));
    expect(graphqlRequest).toHaveBeenCalledTimes(2);
});

it('keeps a slower previous preview out of a newly expanded row', async () => {
    let release!: (value: string) => void;
    const held = new Promise<string>(resolve => { release = resolve; });
    const { result } = setup(async () => page(1, 'row'), async id => id === 1 ? held : 'second');
    act(() => result.current.togglePreview(1));
    act(() => result.current.togglePreview(2));
    await waitFor(() => expect(result.current.preview.data).toBe('second'));
    await act(async () => { release('first'); await held; });
    expect(result.current.preview.data).toBe('second');
    act(() => result.current.setPage(2));
    expect(result.current.expandedId).toBeNull();
});
