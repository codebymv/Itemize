import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import { useOrganization } from '@/hooks/useOrganization';
import { EstimateEditorPage } from './EstimateEditorPage';
import { SentEstimatePage } from './SentEstimatePage';
import { documentId, estimateQuery } from './hooks/documentQueries';

/** An estimate whose terms are fixed is read as a record. A new one and a draft open the form. */
export function EstimatePage() {
    const { id } = useParams<{ id: string }>();
    const { organizationId } = useOrganization();
    const estimateId = documentId(id);
    const { data, refetch } = useQuery({
        ...estimateQuery(organizationId, estimateId, null),
        enabled: Boolean(organizationId && estimateId),
    });
    const estimate = data?.estimate;
    if (!estimate || (estimate.status === 'draft' && !estimate.terms_locked)) return <EstimateEditorPage />;
    return <SentEstimatePage key={estimate.id} estimate={estimate} referencedBy={data.referencedBy} onChanged={async () => { await refetch(); }} />;
}

export default EstimatePage;
