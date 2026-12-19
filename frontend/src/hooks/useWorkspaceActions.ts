import { useMemo } from 'react';
import { useLaunch } from '@/contexts/launch-access';
import { useNavigate } from 'react-router-dom';
import { useWorkspaceCanvasActions } from '@/components/workspace/WorkspaceCanvasActions';
import { useWorkspaceArchive } from '@/hooks/useWorkspaceArchive';
import {
  ESTIMATE_PREFILL_STATE,
  estimatePrefillFromList,
  type WorkspaceActionId,
  type WorkspaceActionSurface,
} from '@/lib/workspaceActions';
import type { List, Note } from '@/types';

type WorkspaceActionCard =
  | { source: 'list'; card: List }
  | { source: 'note'; card: Note };

interface UseWorkspaceActionsOptions {
  onShare: () => void;
}

/**
 * The `/` surface for one card: which actions apply here, and what each one
 * does. Lists can become estimates; anything on the canvas can spawn a
 * neighbour; every card can share. The door actions (`@`, `$`) are listed
 * but never run — the trigger adapter rewrites the input instead.
 */
export const useWorkspaceActions = (
  target: WorkspaceActionCard,
  { onShare }: UseWorkspaceActionsOptions,
): WorkspaceActionSurface => {
  const navigate = useNavigate();
  const canvas = useWorkspaceCanvasActions();
  const { archive } = useWorkspaceArchive();
  const { source, card } = target;
  const access = useLaunch();

  return useMemo(() => {
    const available: WorkspaceActionId[] = [];
    const extrasOffered = access.has('workspaceExtras');
    if (source === 'list' && extrasOffered && access.allows('/estimates')) available.push('turn-into-estimate');
    if (canvas) available.push('new-list', 'new-note');
    if (access.has('sharing') || card.is_public) available.push('share');
    available.push('archive');
    if (access.has('crm')) available.push('mention-client');
    if (extrasOffered) available.push('reference-document');
    if (canvas && extrasOffered) available.push('move-to-frame');

    const run = (id: WorkspaceActionId) => {
      switch (id) {
        case 'turn-into-estimate': {
          if (source !== 'list') return;
          const contactId = card.contact_id;
          navigate(
            {
              pathname: '/estimates/new',
              search: typeof contactId === 'number' && contactId > 0 ? `?contactId=${contactId}` : '',
            },
            { state: { [ESTIMATE_PREFILL_STATE]: estimatePrefillFromList(card) } },
          );
          return;
        }
        case 'new-list':
          canvas?.createListNear(card);
          return;
        case 'new-note':
          canvas?.createNoteNear(card);
          return;
        case 'share':
          onShare();
          return;
        case 'archive':
          void archive(source, card.id);
          return;
        default:
          return;
      }
    };

    return { available, run };
  }, [access, archive, canvas, card, navigate, onShare, source]);
};
