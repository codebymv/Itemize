import React from "react";
import { Badge } from "@/components/ui/badge";
import {
  ExternalLink,
  Zap,
  Crown,
  Building2,
  User,
} from "lucide-react";
import { useSubscriptionState, type Subscription } from "@/contexts/SubscriptionContext";
import { formatBillingDate } from "@/lib/billingDate";
import { Plan, PLAN_METADATA, PLAN_PRICING } from "@/lib/subscription";
import { Spinner } from "@/components/ui/Spinner";
import { Button } from "@/components/ui/button";
import { useManageSubscription } from "@/pages/settings/components/useManageSubscription";

const PLAN_ICONS = {
  free: User,
  starter: Zap,
  unlimited: Crown,
  pro: Building2,
};

/** One sentence on where the plan stands, and a badge when it needs attention. */
function describeStanding(
  subscription: Subscription | null,
  { isTrialing, isLapsed, isPastDue }: { isTrialing: boolean; isLapsed: boolean; isPastDue: boolean },
): { badge?: string; text: string } | null {
  if (!subscription) return null;
  if (isPastDue) {
    const graceEnds = isLapsed ? null : formatBillingDate(subscription.graceEndsAt);
    return {
      badge: "Payment failed",
      text: graceEnds
        ? `Your last payment didn't go through. Update your card by ${graceEnds} to keep your plan.`
        : "Your last payment didn't go through. Update your card to turn your plan back on.",
    };
  }
  if (subscription.status === "trialing") {
    const ends = formatBillingDate(subscription.trial?.endsAt);
    if (isTrialing) return { badge: "Trial active", text: `Trial ends on ${ends}` };
    return { badge: "Trial ended", text: ends ? `Your trial ended on ${ends}. Nothing was deleted.` : "Nothing was deleted." };
  }
  if (isLapsed) return { badge: "Plan ended", text: "Your plan has ended. Nothing was deleted." };
  const periodEnd = formatBillingDate(subscription.currentPeriod?.end);
  if (!periodEnd || subscription.status === "none") return null;
  return { text: `${subscription.cancelAtPeriodEnd ? "Access ends on" : "Renews on"} ${periodEnd}` };
}

export function SubscriptionStatus() {
  const { subscription, planName, isLoading, isTrialing, isLapsed, isPastDue } = useSubscriptionState();
  const manage = useManageSubscription();

  if (isLoading) {
    return (
      <div className="flex h-36 items-center justify-center">
        <Spinner size="md" variant="brand" />
      </div>
    );
  }

  // Default to free if no plan or no subscription
  const currentPlan = (planName?.toLowerCase() as Plan) || "free";
  const planMetadata = PLAN_METADATA[currentPlan] || PLAN_METADATA.free;
  const planPricing = PLAN_PRICING[currentPlan] || PLAN_PRICING.free;
  const PlanIcon = PLAN_ICONS[currentPlan] || User;

  const standing = describeStanding(subscription, { isTrialing, isLapsed, isPastDue });

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-6">
        <div className="min-w-0 space-y-2">
          <p className="text-sm font-medium text-muted-foreground">
            {isLapsed && currentPlan !== "free" ? "Last Plan" : "Current Plan"}
          </p>
          <div className="flex min-w-0 items-center gap-2">
            <PlanIcon className="icon-accent h-5 w-5" />
            <span className="truncate text-2xl font-semibold">
              {planMetadata.displayName}
            </span>
          </div>
        </div>
        <div className="space-y-2 text-right">
          <p className="text-sm font-medium text-muted-foreground">Price</p>
          <div className="whitespace-nowrap text-2xl font-semibold text-foreground">
            {currentPlan === "free" ? "$0" : subscription?.billingPeriod === "yearly"
              ? `$${planPricing.yearly}/year`
              : `$${planPricing.monthly}/month`}
          </div>
          {manage.available && (
            <Button
              variant="link"
              size="inline"
              type="button"
              onClick={() => void manage.open()}
              disabled={manage.opening}
              className="min-h-11 text-icon-accent"
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              {manage.opening ? "Opening billing…" : "Manage billing"}
            </Button>
          )}
        </div>
      </div>

      {standing && (
        <div className="space-y-2">
          {standing.badge && (
            <Badge variant={isPastDue ? "destructive" : "outline"}>
              {standing.badge}
            </Badge>
          )}
          <p className="text-xs text-muted-foreground">{standing.text}</p>
        </div>
      )}
    </div>
  );
}
