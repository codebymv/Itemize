import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuthState } from '@/contexts/AuthContext';
import { useLaunch } from '@/contexts/launch-access';
import { useOrganization } from '@/hooks/useOrganization';
import { askAhead } from './moneyAhead';

/** Someone who opens the dashboard waits for their plan first. The money is asked for beside it, not after it. */
export function AskMoneyAhead() {
  const { pathname } = useLocation();
  const userId = useAuthState().currentUser?.uid;
  const { organizationId } = useOrganization();
  const { loading } = useLaunch();
  const waiting = pathname === '/dashboard' && loading;
  useEffect(() => {
    if (waiting && organizationId && userId) askAhead(organizationId, userId);
  }, [waiting, organizationId, userId]);
  return null;
}
