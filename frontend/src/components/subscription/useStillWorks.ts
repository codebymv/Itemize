import { useQuery } from '@tanstack/react-query';
import { useLaunch } from '@/contexts/launch-access';
import { useSubscriptionState } from '@/contexts/SubscriptionContext';
import { useOrganization } from '@/hooks/useOrganization';
import { getPaymentSettings } from '@/services/invoicesApi';

const PAUSABLE = ['recurring', 'workflows', 'campaigns'];
const SWITCHABLE = ['chat', 'pages', 'workflows'];

/** Whether Stripe is connected. Disconnecting it writes `false` here, so the note never promises a payment that is refused. */
export const cardPaymentsKey = (organizationId?: number | null) => ['card-payments', organizationId] as const;

/**
 * What a plan that has ended still allows, naming only what this person can do here.
 * The links in what was sent work until it is paid, accepted, expired or cancelled (`alreadySent` on the server).
 */
export function useStillWorks(): string {
  const { has } = useLaunch();
  const { isLapsed } = useSubscriptionState();
  const { organization, organizationId } = useOrganization();
  const role = organization?.role;
  const viewer = role === 'viewer';
  const { data: cards } = useQuery({
    queryKey: cardPaymentsKey(organizationId),
    queryFn: async () => Boolean((await getPaymentSettings(organizationId as number)).stripe_connected),
    enabled: isLapsed && !viewer && Boolean(organizationId),
  });
  if (viewer) return 'You can still open and export everything.';
  const can = [
    'open', 'export', 'cancel',
    PAUSABLE.some(has) && 'pause',
    cards && (role === 'owner' || role === 'admin') && 'refund',
    SWITCHABLE.some(has) && 'switch things off',
  ].filter(Boolean);
  const last = can.pop();
  return `You can still ${can.join(', ')} and ${last}. Clients can still accept ${cards ? 'and pay ' : ''}what you sent.`;
}
