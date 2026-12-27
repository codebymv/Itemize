import { useQuery } from '@tanstack/react-query';
import { useParams, useSearchParams } from 'react-router-dom';
import { useOrganization } from '@/hooks/useOrganization';
import { InvoiceEditorPage } from './InvoiceEditorPage';
import { SentInvoicePage } from './SentInvoicePage';
import { canEditInvoice } from './constants/invoiceConstants';
import { documentId, invoiceQuery } from './hooks/documentQueries';

/** An invoice the customer has is read as a record. A new one, a draft and "Change this invoice" open the form. */
export function InvoicePage() {
    const { id } = useParams<{ id: string }>();
    const [searchParams] = useSearchParams();
    const { organizationId } = useOrganization();
    const invoiceId = documentId(id);
    const asked = searchParams.has('edit');
    const { data, refetch } = useQuery({
        ...invoiceQuery(organizationId, invoiceId),
        enabled: Boolean(organizationId && invoiceId),
        // A payment may have come in while the page was in the background. Not while somebody is typing.
        refetchOnWindowFocus: ({ state }) => (state.data?.invoice && state.data.invoice.status !== 'draft' && !asked ? 'always' : false),
    });
    const invoice = data?.invoice;
    if (!invoice || invoice.status === 'draft' || (asked && canEditInvoice(invoice.status))) return <InvoiceEditorPage />;
    return <SentInvoicePage key={invoice.id} invoice={invoice} data={data} onChanged={() => void refetch()} />;
}

export default InvoicePage;
