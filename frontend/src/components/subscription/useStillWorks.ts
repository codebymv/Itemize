import { useLaunch } from '@/contexts/launch-access';
import { useOrganization } from '@/hooks/useOrganization';

const PAUSABLE = ['recurring', 'workflows', 'campaigns'];
const SWITCHABLE = ['chat', 'pages', 'workflows'];

/** Links in what was sent stay usable until it is paid, accepted, expired or cancelled (`alreadySent` on the server). */
const CLIENTS = 'Your clients can still open, accept and pay';

/** What a workspace can still do after its plan has ended, for the person who reads it. */
export function useStillWorks(): string {
  const { has } = useLaunch();
  const role = useOrganization().organization?.role;
  if (role === 'viewer') return 'You can still open and export everything.';
  const more = [
    PAUSABLE.some(has) && 'pause',
    (role === 'owner' || role === 'admin') && 'refund',
    SWITCHABLE.some(has) && 'switch things off',
  ].filter(Boolean);
  if (!more.length) return `You can still open and export everything, and cancel what you sent. ${CLIENTS} it.`;
  const last = more.pop();
  return `You can still open and export everything, ${['cancel', ...more].join(', ')} and ${last}. ${CLIENTS} what you sent.`;
}
