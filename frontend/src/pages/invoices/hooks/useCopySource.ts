import { useQuery } from '@tanstack/react-query';

/**
 * The document a duplicate starts from. `source` is null when nothing is being
 * copied and undefined while the original is still on its way.
 */
export function useCopySource<Document>(
  kind: 'invoice' | 'estimate',
  organizationId: number | undefined | null,
  copyId: number | null,
  load: (id: number, organizationId: number) => Promise<Document>,
) {
  const query = useQuery({
    queryKey: ['document-copy', kind, organizationId, copyId],
    queryFn: () => load(copyId as number, organizationId as number),
    enabled: copyId !== null && Boolean(organizationId),
    refetchOnWindowFocus: false,
  });
  return { source: copyId === null ? null : query.data, failed: query.isError, refetch: query.refetch };
}
