import type { LegacyWorkspaceList } from '@/services/workspaceContentGraphql';

export const unlinkedContent = {
  contact_id: null,
  contact_name: null,
  references: [],
  archived_at: null,
} satisfies Pick<LegacyWorkspaceList, 'contact_id' | 'contact_name' | 'references' | 'archived_at'>;
