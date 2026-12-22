import { useState } from 'react';
import { useToast } from '@/hooks/use-toast';
import { useSubscriptionFeatures, useSubscriptionState } from '@/contexts/SubscriptionContext';

const getErrorMessage = (error: unknown, fallback: string): string =>
  error instanceof Error ? error.message : fallback;

/**
 * The billing portal action, shared by the Manage account row, the quiet link
 * in the plan card and the failed-payment notice. Available to the owner of an
 * organization that has bought a plan, also after a failed payment or a
 * cancellation, because that is where the card and the receipts are. A trial
 * without a card keeps its own Subscribe call to action.
 */
export function useManageSubscription() {
  const { canManageBilling } = useSubscriptionState();
  const { openBillingPortal } = useSubscriptionFeatures();
  const { toast } = useToast();
  const [opening, setOpening] = useState(false);

  const open = async () => {
    if (opening) return;
    setOpening(true);
    try {
      await openBillingPortal();
    } catch (error) {
      setOpening(false);
      toast({
        title: 'Error',
        description: getErrorMessage(error, 'Failed to open billing portal'),
        variant: 'destructive',
      });
    }
  };

  return { available: canManageBilling, opening, open };
}
