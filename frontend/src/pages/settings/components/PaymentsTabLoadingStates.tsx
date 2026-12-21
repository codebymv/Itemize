import React from 'react';
import { Building2 } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { SettingsGrid, SettingsPlanGate, SettingsStack } from '@/components/settings/SettingsPrimitives';
import { ErrorState } from '@/components/ErrorState';
import type { PaymentsLoadError } from '../hooks/usePaymentsTab';

export function PaymentsTabLoadingSkeleton() {
  return (
    <SettingsGrid>
      <SettingsStack>
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Skeleton className="h-4 w-4" />
              <Skeleton className="h-5 w-32" />
            </div>
          </CardHeader>
          <CardContent surface="inset" className="@container space-y-4">
            <div className="grid grid-cols-1 gap-4 @[34rem]:grid-cols-3">
              {[0, 1, 2].map((index) => (
                <div key={index} className="space-y-2">
                  <Skeleton className="h-4 w-24" />
                  <Skeleton className="h-10 w-full" />
                </div>
              ))}
            </div>
            {[0, 1].map((index) => (
              <div key={index} className="space-y-2">
                <Skeleton className="h-4 w-28" />
                <Skeleton className="h-20 w-full" />
              </div>
            ))}
          </CardContent>
        </Card>
      </SettingsStack>

      <SettingsStack fill>
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Skeleton className="h-4 w-4" />
              <Skeleton className="h-5 w-24" />
            </div>
          </CardHeader>
          <CardContent surface="inset" className="@container">
            <div className="grid gap-4 @[28rem]:grid-cols-2">
              {[0, 1].map((index) => (
                <div key={index} className="space-y-2">
                  <Skeleton className="h-4 w-28" />
                  <Skeleton className="h-10 w-full" />
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Skeleton className="h-4 w-4" />
              <Skeleton className="h-5 w-32" />
            </div>
          </CardHeader>
          <CardContent surface="inset">
            <div className="flex items-center gap-3 rounded-lg border p-4">
              <Skeleton className="h-10 w-10 rounded-lg" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-20" />
                <Skeleton className="h-3 w-full max-w-sm" />
              </div>
              <Skeleton className="h-9 w-20" />
            </div>
          </CardContent>
        </Card>
      </SettingsStack>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Skeleton className="h-4 w-4" />
            <Skeleton className="h-5 w-32" />
          </div>
        </CardHeader>
        <CardContent surface="inset">
          <div className="space-y-3">
            {[0, 1].map((index) => (
              <div key={index} className="flex items-center gap-3 rounded-lg border p-3">
                <Skeleton className="h-12 w-12" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-4 w-32" />
                  <Skeleton className="h-3 w-48 max-w-full" />
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </SettingsGrid>
  );
}

export function PaymentsTabErrorState({
  error,
  onRetry,
  onUpgrade,
}: {
  error: Exclude<PaymentsLoadError, null>;
  onRetry: () => void;
  onUpgrade?: () => void;
}) {
  const organizationUnavailable = error === 'organization';
  const subscriptionRequired = error === 'subscription';

  if (subscriptionRequired) {
    return (
      <SettingsPlanGate
        title="Unlock invoicing tools"
        description="Solo unlocks profiles, invoice defaults, and payments."
        onViewPlans={onUpgrade ?? onRetry}
      />
    );
  }

  return (
    <Card>
      <CardContent className="p-0">
        <ErrorState
          kind="section"
          title={organizationUnavailable ? 'Organization unavailable' : 'Unable to load payment settings'}
          description={organizationUnavailable
            ? "We couldn't restore this account's organization. Try again."
            : "We couldn't load invoicing settings. Try again before editing."}
          icon={organizationUnavailable ? Building2 : undefined}
          onAction={onRetry}
        />
      </CardContent>
    </Card>
  );
}
