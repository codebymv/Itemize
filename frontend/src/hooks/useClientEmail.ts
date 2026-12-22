import { useCallback } from 'react';
import { useLaunch } from '@/contexts/launch-access';
import { requestPlanPrompt } from '@/services/planPrompt';

/**
 * Emailing an estimate or an invoice to a client. The action is shown when the
 * workspace can send, and also when a paid plan is the only thing missing. In
 * that case it explains the plan instead of sending.
 */
export function useClientEmail(tool: 'estimateDelivery' | 'invoiceDelivery') {
  const access = useLaunch();
  const ready = access.has(tool);
  const waiting = access.waiting(tool);
  const guard = useCallback((send: () => void) => {
    if (waiting) requestPlanPrompt('email');
    else send();
  }, [waiting]);
  return { offered: ready || waiting, ready, guard };
}
