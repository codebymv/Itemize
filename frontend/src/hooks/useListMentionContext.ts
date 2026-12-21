import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { AVAILABLE_PLANS_PATH } from '@/lib/settingsNavigation';
import type { MentionContext } from '@/components/workspace/MentionInput';
import { useSubscription } from '@/contexts/SubscriptionContext';
import { useLaunch } from '@/contexts/launch-access';
import { useOrganization } from '@/hooks/useOrganization';
import { closedSigils } from '@/lib/mentionTokens';
import type { WorkspaceActionSurface } from '@/lib/workspaceActions';
import type { FrameSurface } from '@/lib/frameSuggestions';

/** The `@`/`$`/`/`/`#` context a list card hands to its item inputs; same gate as the client chip. */
export const useListMentionContext = (
  contactId: number | null | undefined,
  actions?: WorkspaceActionSurface,
  frames?: FrameSurface,
): MentionContext => {
  const { hasFeature } = useSubscription();
  const { organizationId } = useOrganization();
  const navigate = useNavigate();
  const canBind = hasFeature('contacts') && organizationId !== null;
  // A sigil whose list the workspace is not offered stays plain text.
  const closed = closedSigils(useLaunch().has).join('');
  return useMemo(
    () => ({
      organizationId,
      canBind,
      contactId: contactId ?? null,
      triggers: (['@', '$', '/', '#'] as const).filter((sigil) => !closed.includes(sigil)),
      actions,
      frames,
      onUpgrade: () => navigate(AVAILABLE_PLANS_PATH),
    }),
    [actions, canBind, closed, contactId, frames, navigate, organizationId],
  );
};
