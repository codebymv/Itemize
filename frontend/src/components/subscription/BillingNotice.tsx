import type { ReactNode } from 'react';
import { AlertCircle, ArrowRight, Lock } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { useLaunch } from '@/contexts/launch-access';
import { useSubscriptionState } from '@/contexts/SubscriptionContext';
import { formatBillingDate } from '@/lib/billingDate';
import { AVAILABLE_PLANS_PATH } from '@/lib/settingsNavigation';
import { cn } from '@/lib/utils';
import { useManageSubscription } from '@/pages/settings/components/useManageSubscription';
import { useStillWorks } from './useStillWorks';

export function Notice({ tone, icon: Icon, label, children, action }: {
  tone: 'urgent' | 'quiet';
  icon: typeof Lock;
  label: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div
      role="status"
      aria-label={label}
      className={cn(
        'shrink-0 border-b px-4 py-2 font-sans',
        tone === 'urgent'
          ? 'border-red-200 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-300'
          : 'border-primary/30 bg-theme-tint text-foreground dark:border-primary/40',
      )}
    >
      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 sm:flex-nowrap">
        <p className="flex min-w-0 items-center gap-2 text-sm font-medium">
          <Icon className={cn('h-4 w-4 shrink-0', tone === 'quiet' && 'text-icon-accent')} aria-hidden="true" />
          <span>{children}</span>
        </p>
        {action}
      </div>
    </div>
  );
}

/**
 * Shown on every page while the last payment is unpaid. The owner goes straight
 * to the card. Everyone else learns who can fix it.
 */
export function PaymentFailedNotice() {
  const { isPastDue, isLapsed, subscription } = useSubscriptionState();
  const stillWorks = useStillWorks();
  const manage = useManageSubscription();
  if (!isPastDue) return null;

  const graceEnds = isLapsed ? null : formatBillingDate(subscription?.graceEndsAt);
  return (
    <Notice
      tone="urgent"
      icon={AlertCircle}
      label="Payment status"
      action={manage.available ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="border-red-600 bg-transparent text-red-700 dark:border-red-400 dark:text-red-300"
          disabled={manage.opening}
          onClick={() => void manage.open()}
        >
          {manage.opening ? 'Opening billing…' : 'Update card'}
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Button>
      ) : undefined}
    >
      {"The last payment didn't go through. "}
      {manage.available ? 'Update your card ' : 'Ask the workspace owner to update the card '}
      {graceEnds ? `by ${graceEnds} to keep your plan.` : `to make changes again. ${stillWorks}`}
    </Notice>
  );
}

/** Shown above client work after a trial or plan has ended. */
export function ReadOnlyNotice() {
  const navigate = useNavigate();
  const access = useLaunch();
  const { isPastDue, isLapsed, subscription } = useSubscriptionState();
  const stillWorks = useStillWorks();
  // An unpaid plan has its own notice.
  if (!isLapsed || isPastDue) return null;

  return (
    <Notice
      tone="quiet"
      icon={Lock}
      label="Plan status"
      action={access.ownerBuys ? undefined : (
        <Button type="button" size="sm" variant="outline" className="bg-transparent" onClick={() => navigate(AVAILABLE_PLANS_PATH)}>
          See plans
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Button>
      )}
    >
      {subscription?.status === 'trialing' ? 'Your trial has ended. ' : 'Your plan has ended. '}
      {stillWorks}
      {access.ownerBuys ? ' For anything else, ask the workspace owner to choose a plan.' : ' Anything else needs a plan.'}
    </Notice>
  );
}
