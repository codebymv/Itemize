import { UserCog } from 'lucide-react';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { SettingsSectionTitle } from '@/components/settings/SettingsPrimitives';
import { cn } from '@/lib/utils';
import { AccountDataExportAction } from './AccountDataExportCard';
import { AccountDeletionAction } from './AccountDeletionCard';
import { ManageSubscriptionAction } from './ManageSubscriptionCard';
import { useManageSubscription } from './useManageSubscription';

// The row forms once its widest button fits every column of the card, wherever the card sits.
const TWO_ACTIONS = {
  row: '@[32rem]:grid-cols-2 @[32rem]:gap-0',
  first: '@[32rem]:pr-5',
  next: 'border-t pt-5 @[32rem]:border-l @[32rem]:border-t-0 @[32rem]:pl-5 @[32rem]:pt-0',
};
const THREE_ACTIONS = {
  row: '@[48rem]:grid-cols-3 @[48rem]:gap-0',
  first: '@[48rem]:pr-5',
  next: 'border-t pt-5 @[48rem]:border-l @[48rem]:border-t-0 @[48rem]:pl-5 @[48rem]:pt-0',
};

/**
 * The account-level actions on one row: subscription (when there is a live
 * paid plan), export, delete. Left to right they escalate from primary to
 * neutral to destructive.
 */
export function ManageAccountCard() {
  const { available: canManageSubscription } = useManageSubscription();
  const layout = canManageSubscription ? THREE_ACTIONS : TWO_ACTIONS;
  return (
    <Card>
      <CardHeader>
        <SettingsSectionTitle icon={UserCog}>Manage account</SettingsSectionTitle>
      </CardHeader>
      <CardContent surface="inset" className="@container">
        <div className={cn('grid gap-5', layout.row)}>
          {canManageSubscription && (
            <div className={layout.first}>
              <ManageSubscriptionAction />
            </div>
          )}
          <div className={cn(layout.first, canManageSubscription && layout.next)}>
            <AccountDataExportAction />
          </div>
          <div className={layout.next}>
            <AccountDeletionAction />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
