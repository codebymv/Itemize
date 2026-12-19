import { ReactNode, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuthState } from '@/contexts/AuthContext';
import { useOrganization } from '@/hooks/useOrganization';
import { graphqlRequest } from '@/services/graphqlClient';
import { LaunchContext, projectAccess } from './launch-access';

export function LaunchProvider({ children }: { children: ReactNode }) {
  const { currentUser } = useAuthState();
  const { organizationId, error: organizationError, refresh } = useOrganization();
  const signedIn = !!currentUser;
  const active = signedIn && !!organizationId;
  const { data, isError, isLoading, refetch } = useQuery({
    queryKey: ['workspace-capabilities', currentUser?.uid, organizationId],
    enabled: active,
    retry: 1,
    refetchInterval: 60_000,
    queryFn: async ({ signal }) => (await graphqlRequest<{ workspaceCapabilities: string[] }, Record<string, never>>(
      'query WorkspaceCapabilities { workspaceCapabilities }', {}, organizationId!, signal,
    )).workspaceCapabilities,
  });
  // A refresh that fails keeps the last answer. Only a workspace with no answer at all is unverified.
  const failed = signedIn && (active ? isError && !data : !!organizationError);
  const pending = signedIn && !failed && (active ? isLoading : true);
  const value = useMemo(() => projectAccess(
    active ? data ?? [] : [],
    pending,
    failed,
    () => { void (active ? refetch() : refresh()); },
  ), [active, data, failed, pending, refetch, refresh]);
  return <LaunchContext.Provider value={value}>{children}</LaunchContext.Provider>;
}
