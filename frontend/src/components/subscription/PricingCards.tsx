/**
 * Pricing Cards Component
 * Displays subscription plans for landing page and dashboard
 * Theme-aware design matching itemize.cloud visual language
 */

import { Check, Loader2, Zap, Crown, Building2, User } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';
import { 
    Plan, 
    PLANS,
    PLAN_METADATA, 
    PLAN_PRICING,
    PLAN_TIER_ORDER 
} from '@/lib/subscription';
import { useLaunch } from '@/contexts/launch-access';

// Plan features - aligned with actual itemize.cloud capabilities
const PLAN_FEATURES: Record<Plan, string[]> = {
    free: [
        'Full Workspace: lists, notes, whiteboards, and canvas',
        'Organize, share, and keep work in one place',
        'Own 1 organization',
        '1 team member',
        'Upgrade when you need CRM and billing',
    ],
    starter: [
        'Full Workspace included',
        'Own up to 3 organizations',
        '5,000 contacts and 3 calendars',
        'Invoices and 25 documents first sent for signature per UTC month',
        '5 workflows, 10 forms and 10 pages',
        '3 seats per organization',
        '1,000 metered emails per month',
    ],
    unlimited: [
        'Everything in Solo',
        'Own unlimited organizations',
        'No monthly cap on signature documents',
        '25,000 contacts and 10 seats per organization',
        '25 workflows, 50 forms and 50 pages',
        '10,000 metered emails per month',
    ],
    pro: [
        'Everything in Studio',
        'Legacy agency features',
        'Not offered to new buyers',
    ],
};

// What a line promises, for a signed-in workspace that is not offered every tool.
// A line is kept when all of `needs` (or one of `any`) is offered. `otherwise` replaces it.
const FEATURE_TOOLS: Record<string, { needs?: string[]; any?: string[]; otherwise?: string }> = {
    'Full Workspace: lists, notes, whiteboards, and canvas': { needs: ['workspaceExtras'], otherwise: 'Workspace: lists, notes, and canvas' },
    'Organize, share, and keep work in one place': { needs: ['sharing'], otherwise: 'Organize and keep work in one place' },
    'Full Workspace included': { needs: ['workspaceExtras'], otherwise: 'Workspace included' },
    '5,000 contacts and 3 calendars': { needs: ['booking'], otherwise: '5,000 contacts' },
    'Invoices and 25 documents first sent for signature per UTC month': { needs: ['signatures'], otherwise: 'Estimates and invoices' },
    '5 workflows, 10 forms and 10 pages': { needs: ['workflows', 'forms', 'pages'] },
    '3 seats per organization': { needs: ['team'] },
    '1,000 metered emails per month': { any: ['estimateDelivery', 'invoiceDelivery', 'messaging', 'campaigns', 'workflows'] },
    'No monthly cap on signature documents': { needs: ['signatures'] },
    '25,000 contacts and 10 seats per organization': { needs: ['team'], otherwise: '25,000 contacts' },
    '25 workflows, 50 forms and 50 pages': { needs: ['workflows', 'forms', 'pages'] },
    '10,000 metered emails per month': { any: ['estimateDelivery', 'invoiceDelivery', 'messaging', 'campaigns', 'workflows'] },
};

const offeredFeatures = (features: string[], has: (name: string) => boolean): string[] => features.flatMap((feature) => {
    const tools = FEATURE_TOOLS[feature];
    if (!tools || ((tools.needs ?? []).every(has) && (!tools.any || tools.any.some(has)))) return [feature];
    return tools.otherwise ? [tools.otherwise] : [];
});

interface PricingCardsProps {
    /**
     * Hide the free plan (for upgrade/landing displays)
     */
    hideFree?: boolean;
    
    /**
     * Hide the starter plan (for upgrade dialogs)
     */
    hideStarter?: boolean;

    /**
     * Hide the legacy agency tier (default: off the public catalog)
     */
    hidePro?: boolean;
    
    /**
     * Current user's plan (to show "Current Plan" badge)
     */
    currentPlan?: Plan;
    
    /**
     * Variant: 'landing' for public pages, 'dashboard' for settings
     */
    variant?: 'landing' | 'dashboard';
    
    /**
     * Callback when user clicks upgrade button
     */
    onUpgrade?: (planId: Plan) => void;

    /** Free organizations may start one no-card Solo trial. */
    starterTrialEligible?: boolean;

    /** A no-card Solo trial can convert its current plan through checkout. */
    canSubscribeCurrentTrial?: boolean;
    
    /**
     * Show loading state on buttons
     */
    isLoading?: boolean;
    
    /**
     * Show yearly pricing toggle
     */
    showYearlyToggle?: boolean;
    
    /**
     * Current billing period
     */
    billingPeriod?: 'monthly' | 'yearly';
    
    /**
     * Callback when billing period changes
     */
    onBillingPeriodChange?: (period: 'monthly' | 'yearly') => void;
}

// Icon mapping for plans
const PLAN_ICONS = {
    free: User,
    starter: Zap,
    unlimited: Crown,
    pro: Building2,
};

export function PricingCards({
    hideFree = true,
    hideStarter = false,
    hidePro = true,
    currentPlan,
    variant = 'landing',
    onUpgrade,
    starterTrialEligible = false,
    canSubscribeCurrentTrial = false,
    isLoading = false,
    showYearlyToggle = true,
    billingPeriod = 'monthly',
    onBillingPeriodChange,
}: PricingCardsProps) {
    // The public page describes the product. Inside a workspace the cards follow what it is offered.
    const access = useLaunch();
    const inWorkspace = variant === 'dashboard';
    const canStartTrial = !inWorkspace || access.invited;
    const canBuy = !inWorkspace || (access.invited && access.has('checkout'));
    const cardBg = 'bg-card';
    const cardBorder = 'border-border';
    const textPrimary = 'text-foreground';
    const textSecondary = 'text-muted-foreground';
    const textMuted = 'text-muted-foreground';
    
    // Highlighted card uses blue/indigo gradient
    const highlightedBg = 'bg-gradient-to-b from-blue-600 to-indigo-700';
    const highlightedBorder = 'border-blue-600';
    
    // Build plans array based on hide flags
    let plans: Plan[] = [PLANS.STARTER, PLANS.UNLIMITED, PLANS.PRO];
    if (!hideFree) {
        plans = [PLANS.FREE, ...plans];
    }
    if (hideStarter) {
        plans = plans.filter(p => p !== PLANS.STARTER);
    }
    if (hidePro) {
        plans = plans.filter(p => p !== PLANS.PRO);
    }

    // Get action label based on plan comparison
    const getActionLabel = (targetPlan: Plan): string => {
        if (!currentPlan) return 'Upgrade';
        if (canSubscribeCurrentTrial && targetPlan === PLANS.STARTER) return 'Subscribe';
        if (currentPlan === targetPlan) return 'Current';
        if (starterTrialEligible && targetPlan === PLANS.STARTER) return 'Start Trial';
        
        const currentTier = PLAN_TIER_ORDER[currentPlan] || 0;
        const targetTier = PLAN_TIER_ORDER[targetPlan] || 0;
        
        return targetTier > currentTier ? 'Upgrade' : 'Downgrade';
    };

    // Get button classes based on variant and state
    const getButtonClass = (plan: Plan, isHighlighted: boolean, isCurrentPlan: boolean) => {
        if (isCurrentPlan) {
            return cn(
                'w-full',
                isHighlighted
                    ? 'bg-white/30 text-white cursor-default'
                    : 'bg-muted text-muted-foreground cursor-default'
            );
        }
        
        if (isHighlighted) {
            return cn(
                'w-full',
                'bg-white text-indigo-700 hover:bg-blue-50'
            );
        }
        
        return cn(
            'w-full',
            'bg-gradient-to-r from-blue-600 to-indigo-600 text-white hover:from-blue-700 hover:to-indigo-700'
        );
    };

    const handlePlanClick = (plan: Plan) => {
        if (currentPlan === plan && !canSubscribeCurrentTrial) return;
        if (onUpgrade) {
            onUpgrade(plan);
        }
    };

    return (
        <div className="space-y-6">
            {/* Billing Period Toggle */}
            {showYearlyToggle && onBillingPeriodChange && (
                <div className="flex justify-center">
                    <Tabs
                        value={billingPeriod}
                        onValueChange={(value) => onBillingPeriodChange(value as 'monthly' | 'yearly')}
                    >
                        <TabsList aria-label="Billing period">
                            <TabsTrigger value="monthly" className="px-4">
                                Monthly
                            </TabsTrigger>
                            <TabsTrigger value="yearly" className="gap-2 px-4">
                                Yearly
                                <Badge
                                    variant="secondary"
                                    className="bg-green-100 text-green-700 dark:bg-green-900/50 dark:text-green-400"
                                >
                                    Save 17%
                                </Badge>
                            </TabsTrigger>
                        </TabsList>
                    </Tabs>
                </div>
            )}

            {/* Pricing Cards Grid */}
            <div className={cn(
                'grid gap-6',
                plans.length === 1 ? 'md:grid-cols-1' : 'md:grid-cols-2'
            )}>
                {plans.map((planId) => {
                    const meta = PLAN_METADATA[planId];
                    const itemizeMeta = PLAN_METADATA[planId];
                    const pricing = PLAN_PRICING[planId];
                    const features = inWorkspace ? offeredFeatures(PLAN_FEATURES[planId], access.has) : PLAN_FEATURES[planId];
                    const Icon = PLAN_ICONS[planId];
                    const isHighlighted = planId === 'unlimited';
                    const isCurrentPlan = currentPlan === planId;
                    const isConvertibleTrial =
                        canSubscribeCurrentTrial && planId === PLANS.STARTER;
                    const actionLabel = getActionLabel(planId);
                    const actionClosed = !(isCurrentPlan && !isConvertibleTrial)
                        && !(actionLabel === 'Start Trial' ? canStartTrial : canBuy);
                    
                    const price = billingPeriod === 'yearly' 
                        ? pricing.yearlyMonthly 
                        : pricing.monthly;
                    const originalPrice = billingPeriod === 'yearly' 
                        ? pricing.monthly 
                        : null;

                    return (
                        <div
                            key={planId}
                            className={cn(
                                'relative rounded-2xl p-6 flex flex-col border',
                                isHighlighted
                                    ? cn(highlightedBg, highlightedBorder, 'text-white')
                                    : cn(cardBg, cardBorder)
                            )}
                        >
                            {/* Popular Badge */}
                            {meta.popular && (
                                <div className="absolute -top-3 left-1/2 -translate-x-1/2">
                                    <Badge className="bg-amber-400 text-amber-900 font-semibold shadow-md">
                                        Most Popular
                                    </Badge>
                                </div>
                            )}

                            {/* Current Plan Badge */}
                            {isCurrentPlan && (
                                <div className="absolute -top-3 right-4">
                                    <Badge className="bg-green-500 text-white shadow-md">
                                        Current Plan
                                    </Badge>
                                </div>
                            )}

                            {/* Header */}
                            <div className="mb-6">
                                <div className="flex items-center gap-2 mb-2">
                                    <Icon className={cn(
                                        'h-6 w-6',
                                        isHighlighted
                                            ? 'text-white'
                                            : 'text-blue-600 dark:text-blue-400'
                                    )} />
                                    <h3 className={cn(
                                        'text-lg font-semibold',
                                        isHighlighted ? 'text-white' : textPrimary
                                    )}>
                                        {itemizeMeta.displayName}
                                    </h3>
                                </div>
                                
                                <div className="flex items-baseline gap-2 mt-2">
                                    {originalPrice && (
                                        <span className={cn(
                                            'text-lg line-through',
                                            isHighlighted ? 'text-blue-200' : textMuted
                                        )}>
                                            ${originalPrice}
                                        </span>
                                    )}
                                    <span className={cn(
                                        'text-3xl font-bold',
                                        isHighlighted ? 'text-white' : textPrimary
                                    )}>
                                        ${billingPeriod === 'yearly' && price > 0 ? price.toFixed(2) : price}
                                    </span>
                                    <span className={cn(
                                        isHighlighted ? 'text-blue-100' : textSecondary
                                    )}>
                                        /month
                                    </span>
                                </div>
                                
                                {billingPeriod === 'yearly' && price > 0 && (
                                    <p className={cn('mt-1 text-sm', isHighlighted ? 'text-blue-100' : textSecondary)}>
                                        ${pricing.yearly} billed annually
                                    </p>
                                )}

                                <p className={cn(
                                    'mt-2 text-sm',
                                    isHighlighted ? 'text-blue-100' : textSecondary
                                )}>
                                    {itemizeMeta.tagline}
                                </p>
                            </div>

                            {/* Features */}
                            <ul className="space-y-3 flex-1 mb-6">
                                {features.map((feature, idx) => (
                                    <li key={idx} className="flex items-start gap-2">
                                        <Check className={cn(
                                            'h-4 w-4 mt-0.5 flex-shrink-0',
                                            isHighlighted
                                                ? 'text-blue-200'
                                                : 'text-blue-600 dark:text-blue-400'
                                        )} />
                                        <span className={cn(
                                            'text-sm',
                                            isHighlighted ? 'text-white' : textSecondary
                                        )}>
                                            {feature}
                                        </span>
                                    </li>
                                ))}
                            </ul>

                            {/* CTA Button */}
                            {actionClosed ? (
                                <p className={cn('text-center text-sm', isHighlighted ? 'text-blue-100' : textMuted)}>
                                    {access.invited
                                        ? "Buying a plan isn't open for this workspace yet."
                                        : 'An invitation is needed to change plans.'}
                                </p>
                            ) : (
                            <Button
                                type="button"
                                className={getButtonClass(
                                    planId,
                                    isHighlighted,
                                    isCurrentPlan && !isConvertibleTrial,
                                )}
                                onClick={() => handlePlanClick(planId)}
                                disabled={isLoading || (isCurrentPlan && !isConvertibleTrial)}
                            >
                                {isLoading ? (
                                    <span className="flex items-center gap-2">
                                        <Loader2 className="h-4 w-4 animate-spin" />
                                        Processing...
                                    </span>
                                ) : isConvertibleTrial ? (
                                    `Subscribe to ${itemizeMeta.name}`
                                ) : isCurrentPlan ? (
                                    'Current Plan'
                                ) : (
                                    variant === 'landing' && !currentPlan
                                        ? planId === PLANS.FREE ? 'Start free' : 'Start Solo trial'
                                        : actionLabel === 'Start Trial'
                                        ? `Start ${itemizeMeta.name} Trial`
                                        : `${actionLabel} to ${itemizeMeta.name}`
                                )}
                            </Button>
                            )}
                        </div>
                    );
                })}
            </div>

            {/* Footer */}
            <p className={cn('text-center text-sm', textMuted)}>
                {variant === 'landing' && !currentPlan
                    ? 'Paid plans are billed per organization. Workflow actions and sending channels depend on setup. Metered emails include contact, campaign and workflow emails.'
                    : starterTrialEligible && canStartTrial
                    ? 'Start Solo free for 14 days. No credit card required.'
                    : 'Subscriptions are managed securely through Stripe.'}
            </p>
        </div>
    );
}

export default PricingCards;
