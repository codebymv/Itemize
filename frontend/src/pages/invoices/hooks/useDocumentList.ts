import { useCallback, useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { graphqlRequest } from '@/services/graphqlClient';

type DocumentKind = 'invoices' | 'estimates';
export type SummaryRow = { status: string; currency: string; amount: string; count: number };

type SummaryResponse = { summary: SummaryRow[] };

const summaries = {
    invoices: (org: number) => graphqlRequest<SummaryResponse, Record<string, never>>(
        'query InvoiceOverview { summary: invoiceStatusSummary { status currency amount count } }', {}, org,
    ),
    estimates: (org: number) => graphqlRequest<SummaryResponse, Record<string, never>>(
        'query EstimateOverview { summary: estimateStatusSummary { status currency amount count } }', {}, org,
    ),
};

export function useDocumentList<Row, Detail = Row>(
    kind: DocumentKind,
    organizationId: number | null,
    fetchPage: (params: { page: number; search?: string; status: string }, organization: number) => Promise<{
        rows: Row[];
        pagination: { asOfDate?: string; page: number; limit: number; total: number; totalPages: number };
    }>,
    fetchPreview: (id: number, organization: number) => Promise<Detail>,
) {
    const client = useQueryClient();
    const [expandedId, setExpandedId] = useState<number | null>(null);
    const [searchQuery, setSearchText] = useState('');
    const [search, setSearch] = useState('');
    const [status, setStatus] = useState('all');
    const [position, setPosition] = useState({ organizationId, page: 1 });
    const page = position.organizationId === organizationId ? position.page : 1;
    const setPage = useCallback((page: number) => {
        setExpandedId(null);
        setPosition({ organizationId, page });
    }, [organizationId]);
    const setSearchQuery = useCallback((value: string) => {
        setExpandedId(null);
        setSearchText(value);
    }, []);

    useEffect(() => {
        if (searchQuery.trim() === search) return;
        const timer = window.setTimeout(() => {
            setSearch(searchQuery.trim());
            setPage(1);
        }, 250);
        return () => window.clearTimeout(timer);
    }, [search, searchQuery, setPage]);

    const searchTooLong = search.length > 100;
    const key = ['document-list', organizationId, kind];
    const options = { enabled: !!organizationId, gcTime: 0, retry: false, refetchOnWindowFocus: false };
    const list = useQuery({
        ...options,
        enabled: !!organizationId && !searchTooLong,
        queryKey: [...key, page, status, search],
        queryFn: () => fetchPage({ page, status, search: search || undefined }, organizationId!),
    });
    // A late response cannot replace the preview of a different selection.
    const preview = useQuery({
        ...options,
        enabled: !!organizationId && expandedId !== null,
        queryKey: [...key, 'preview', expandedId],
        queryFn: () => fetchPreview(expandedId!, organizationId!),
    });
    // Overview is workspace-wide. Search, tabs and pagination only change the rows.
    const overview = useQuery({
        ...options,
        queryKey: [...key, 'summary'],
        queryFn: async () => (await summaries[kind](organizationId!)).summary,
    });
    const lastPage = Math.max(1, list.data?.pagination.totalPages ?? page);
    useEffect(() => {
        if (page > lastPage) setPage(lastPage);
    }, [page, lastPage, setPage]);
    const refresh = useCallback(async () => {
        await client.invalidateQueries({ queryKey: ['document-list', organizationId, kind] });
    }, [client, kind, organizationId]);
    return {
        expandedId,
        togglePreview: (id: number) => setExpandedId(current => current === id ? null : id),
        preview,
        rows: list.data?.rows ?? [],
        pagination: list.data?.pagination,
        setPage,
        searchQuery, setSearchQuery, activeTab: status,
        setActiveTab: (value: string) => { setStatus(value); setPage(1); },
        loading: !!organizationId && !searchTooLong && (list.isPending || page > lastPage),
        loadError: searchTooLong ? 'Use 100 characters or fewer to search.' : list.isError ? `Could not load ${kind}. Try again.` : null,
        summary: overview.data ?? [], summaryLoading: overview.isPending, summaryFailed: overview.isError,
        refresh,
    };
}
