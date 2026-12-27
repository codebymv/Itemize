import { queryOptions } from '@tanstack/react-query';
import { hasPendingEmailOutcome } from '@/lib/emailDelivery';
import type { Estimate } from '@/services/estimatesApi';
import { getEstimateEditorBootstrapViaGraphql, getInvoiceEditorBootstrapViaGraphql } from '@/services/salesDocumentEditorGraphql';

/** Its terms are fixed: the customer has it, or an email with it is on its way. */
export const isFixed = ({ status, terms_locked }: Pick<Estimate, 'status' | 'terms_locked'>) => status !== 'draft' || Boolean(terms_locked);

// One read for the form and the record. Both can be on the page's way at once, and the server is asked once.

export const invoiceQuery = (organizationId: number | null | undefined, invoiceId: number | null) => queryOptions({
    queryKey: ['invoice-editor-bootstrap', organizationId, invoiceId],
    queryFn: ({ signal }) => getInvoiceEditorBootstrapViaGraphql(organizationId as number, invoiceId, signal),
    // The form starts from this once. A kept copy would bring back an address or a text that was changed since.
    gcTime: 0,
});

export const estimateQuery = (organizationId: number | null | undefined, estimateId: number | null, contactId: number | null) => queryOptions({
    queryKey: ['estimate-editor-bootstrap', organizationId, estimateId, contactId],
    queryFn: ({ signal }) => getEstimateEditorBootstrapViaGraphql(organizationId as number, estimateId, contactId, signal),
    // It decides between the form and the record. A kept copy would open the draft of one that went out since.
    gcTime: 0,
    // The customer may have answered while the page was in the background. Not while somebody is typing.
    refetchOnWindowFocus: ({ state }) => (state.data?.estimate && isFixed(state.data.estimate) ? 'always' : false),
    refetchInterval: (query) => (query.state.data?.estimate && hasPendingEmailOutcome(query.state.data.estimate) ? 15_000 : false),
});

/** The number in the address, or null when it can't be one. */
export const documentId = (id: string | undefined): number | null => {
    const number = Number(id);
    return Number.isSafeInteger(number) && number > 0 ? number : null;
};
