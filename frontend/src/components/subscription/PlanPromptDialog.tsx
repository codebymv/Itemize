import { useEffect, useState } from 'react';
import { ArrowRight, CreditCard, Eye, Lock, Mail } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { ModalContent, ModalFooter, ModalHeader } from '@/components/ui/modal';
import { useLaunch } from '@/contexts/launch-access';
import { useSubscriptionState } from '@/contexts/SubscriptionContext';
import { windowExplainsRefusal } from '@/hooks/use-toast';
import { AVAILABLE_PLANS_PATH } from '@/lib/settingsNavigation';
import { useManageSubscription } from '@/pages/settings/components/useManageSubscription';
import { onPlanPrompt, type PlanPromptReason } from '@/services/planPrompt';
import { VIEWER_DESCRIPTION, VIEWER_TITLE } from './viewerCopy';

/** The one dialog that says why an action was refused, and leads to the plans or to the card. */
export function PlanPromptDialog() {
  const navigate = useNavigate();
  const access = useLaunch();
  const { isLapsed, isSubscribed, isTrialing, isPastDue, subscription } = useSubscriptionState();
  const manage = useManageSubscription();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<PlanPromptReason>('changes');
  const viewer = reason === 'viewer';

  useEffect(() => onPlanPrompt((next) => {
    setReason(next);
    setOpen(true);
    // Now, not after the next render: the page that asked for the change is about to say that it failed.
    if (next === 'viewer') windowExplainsRefusal(true);
  }), []);
  useEffect(() => {
    if (!open || !viewer) return;
    return () => windowExplainsRefusal(false);
  }, [open, viewer]);

  const confirming = reason === 'email' && isSubscribed && !isTrialing && !isPastDue;
  const copy = viewer
    ? {
      icon: Eye,
      title: VIEWER_TITLE,
      description: VIEWER_DESCRIPTION,
    }
    : isPastDue
    ? {
      icon: CreditCard,
      title: 'Update your card',
      description: manage.available
        ? "Your last payment didn't go through. Update your card to continue."
        : "The last payment didn't go through. Ask the workspace owner to update the card.",
    }
    : confirming
    ? {
      icon: Mail,
      title: 'Almost ready',
      description: "We're confirming your card with Stripe. This usually takes a minute. Then try again.",
    }
    : reason === 'email'
    ? {
      icon: Mail,
      title: 'Emailing clients starts with a paid plan',
      description: access.ownerBuys
        ? 'Ask the workspace owner to choose a plan. Your draft is saved.'
        : 'Subscribe to email estimates and invoices from Itemize. Your draft is saved.',
    }
    : !isLapsed
    ? {
      icon: Lock,
      title: 'This needs a plan',
      description: access.ownerBuys ? 'Ask the workspace owner to choose a plan.' : 'Choose a plan to continue.',
    }
    : {
      icon: Lock,
      title: subscription?.status === 'trialing' ? 'Your trial has ended' : 'Your plan has ended',
      description: access.ownerBuys
        ? 'You can still open and export everything. Ask the workspace owner to choose a plan to make changes.'
        : 'You can still open and export everything. Choose a plan to make changes.',
    };

  const close = () => setOpen(false);
  const showPlans = !viewer && !isPastDue && !confirming && !access.ownerBuys;
  const showCard = !viewer && isPastDue && manage.available;

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) close(); }}>
      <ModalContent size="sm">
        <ModalHeader icon={copy.icon} title={copy.title} description={copy.description} />
        <ModalFooter className="border-t-0">
          <Button variant="outline" type="button" onClick={() => { if (confirming) access.retry(); close(); }}>
            {showPlans || showCard ? 'Not now' : 'OK'}
          </Button>
          {showPlans && (
            <Button type="button" onClick={() => { close(); navigate(AVAILABLE_PLANS_PATH); }}>
              See plans
              <ArrowRight className="h-4 w-4" />
            </Button>
          )}
          {showCard && (
            <Button type="button" disabled={manage.opening} onClick={() => void manage.open()}>
              {manage.opening ? 'Opening billing…' : 'Update card'}
              <ArrowRight className="h-4 w-4" />
            </Button>
          )}
        </ModalFooter>
      </ModalContent>
    </Dialog>
  );
}
