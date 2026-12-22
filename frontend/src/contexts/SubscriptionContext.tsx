/**
 * @deprecated Use ../lib/subscription.ts and ../services/billingApi.ts instead
 * This context is kept for backward compatibility.
 * 
 * Subscription Context
 * Provides subscription state and feature gating throughout the app
 */

import React, { createContext, useContext, useCallback, ReactNode, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useLocation } from 'react-router-dom';
import {
  billingApi,
  BillingStatus,
} from '../services/billingApi';
import {
  PLAN_METADATA,
  Plan,
  getPlanTier
} from '../lib/subscription';
import { isPublicAuthSkipPath } from './AuthContext';
import { useOrganizationContext } from './organization-context';
import { useOrganizationBootstrap } from '@/hooks/useOrganizationBootstrap';
import {
  organizationBootstrapQueryKey,
  type OrganizationBootstrap,
} from '@/services/organizationBootstrapGraphql';
import { useBillingSessionNavigation } from '@/hooks/useBillingSessionNavigation';

// Legacy Types (re-defined here to remove dependency on subscriptionsApi.ts)
export interface Subscription {
  hasSubscription: boolean;
  status: 'none' | 'trialing' | 'active' | 'past_due' | 'canceled' | 'unpaid';
  planName?: string;
  displayName?: string;
  tierLevel?: number;
  billingPeriod?: 'monthly' | 'yearly';
  currentPeriod?: {
    start: string;
    end: string;
  };
  trialStartedAt?: string | null;
  trialEligible: boolean;
  trial?: {
    startsAt: string | null;
    endsAt: string;
    isActive: boolean;
  } | null;
  cancelAtPeriodEnd?: boolean;
  /** Set after a failed payment: paid tools keep working until then. */
  graceEndsAt?: string | null;
  /** The organization has bought a plan before, so there is a billing portal to open. */
  hasBillingAccount?: boolean;
  features?: Record<string, boolean>;
  limits?: Record<string, number>;
}

export type FeatureName =
  | 'contacts'
  | 'pipelines'
  | 'calendars'
  | 'forms'
  | 'landing_pages'
  | 'email_templates'
  | 'sms_templates'
  | 'conversations'
  | 'basic_automation'
  | 'signature_documents'
  | 'api_access'
  | 'advanced_workflows'
  | 'unlimited_orgs'
  | 'white_label'
  | 'custom_domains'
  | 'saas_mode'
  | 'client_billing'
  | 'priority_support';

// Usage types for type safety
type SubscriptionStatus = Subscription['status'];

const toSubscriptionStatus = (status: string | undefined): SubscriptionStatus => {
  const validStatuses: SubscriptionStatus[] = ['none', 'trialing', 'active', 'past_due', 'canceled', 'unpaid'];
  return status && validStatuses.includes(status as SubscriptionStatus) ? status as SubscriptionStatus : 'none';
};

const getErrorMessage = (error: unknown, fallback: string): string => {
  return error instanceof Error ? error.message : fallback;
};

const isFuture = (value: string | null | undefined): boolean => Boolean(value) && new Date(value!).getTime() > Date.now();

const toLegacySubscription = (status: BillingStatus): Subscription => ({
  hasSubscription: !!status.stripe_subscription_id,
  status: toSubscriptionStatus(status.subscription_status),
  planName: status.plan,
  displayName: PLAN_METADATA[status.plan as Plan]?.displayName,
  tierLevel: getPlanTier(status.plan as Plan),
  billingPeriod: status.billing_period,
  trialStartedAt: status.trial_started_at,
  trialEligible: status.trial_eligible,
  currentPeriod: status.billing_period_start && status.billing_period_end ? {
    start: status.billing_period_start,
    end: status.billing_period_end,
  } : undefined,
  trial: status.trial_ends_at ? {
    startsAt: status.trial_started_at,
    endsAt: status.trial_ends_at,
    isActive: status.subscription_status === 'trialing' && isFuture(status.trial_ends_at),
  } : null,
  cancelAtPeriodEnd: status.cancel_at_period_end,
  graceEndsAt: status.grace_ends_at,
  hasBillingAccount: Boolean(status.stripe_customer_id),
  features: {},
  limits: {
    emails: status.emails_limit,
    sms: status.sms_limit,
    api_calls: status.api_calls_limit,
    contacts: status.contacts_limit,
    users: status.users_limit,
    workflows: status.workflows_limit,
    landing_pages: status.landing_pages_limit,
    forms: status.forms_limit,
    calendars: status.calendars_limit,
  },
});

interface SubscriptionStateContextType {
  subscription: Subscription | null;
  isLoading: boolean;
  error: string | null;

  // Computed values
  isSubscribed: boolean;
  isTrialing: boolean;
  /** The last payment failed and has not been made good. */
  isPastDue: boolean;
  /** Had a trial or a plan and no longer does. Records stay readable, changes need a plan. */
  isLapsed: boolean;
  /** This member can open the Stripe billing portal. */
  canManageBilling: boolean;
  tierLevel: number;
  planName: string | null;
}

interface SubscriptionFeaturesContextType {
  hasFeature: (feature: FeatureName) => boolean;
  requiresUpgrade: (feature: FeatureName) => boolean;
  getRequiredTier: (feature: FeatureName) => number;
  refreshSubscription: () => Promise<Subscription | null>;
  startSoloTrial: () => Promise<void>;
  startCheckout: (planName: 'starter' | 'unlimited' | 'pro', billingPeriod: 'monthly' | 'yearly') => Promise<void>;
  openBillingPortal: () => Promise<void>;
}

const SubscriptionStateContext = createContext<SubscriptionStateContextType | null>(null);
const SubscriptionFeaturesContext = createContext<SubscriptionFeaturesContextType | null>(null);

// Feature tier requirements
const FEATURE_TIERS: Record<FeatureName, number> = {
  contacts: 1,
  pipelines: 1,
  calendars: 1,
  forms: 1,
  landing_pages: 1,
  email_templates: 1,
  sms_templates: 1,
  conversations: 1,
  basic_automation: 1,
  signature_documents: 1,
  api_access: 2,
  advanced_workflows: 2,
  unlimited_orgs: 2,
  white_label: 2,
  custom_domains: 2,
  saas_mode: 3,
  client_billing: 3,
  priority_support: 2,
};

interface SubscriptionProviderProps {
  children: ReactNode;
  /**
   * Whether the user is authenticated (passed from parent)
   */
  isAuthenticated?: boolean;
}

export function SubscriptionProvider({ children, isAuthenticated = false }: SubscriptionProviderProps) {
  const { pathname } = useLocation();
  const { organization, organizationId } = useOrganizationContext();
  const queryClient = useQueryClient();
  const skipFetch = isPublicAuthSkipPath(pathname);
  const bootstrapEnabled = !skipFetch && isAuthenticated && organizationId !== null;
  const bootstrap = useOrganizationBootstrap(bootstrapEnabled);
  const refetchBootstrap = bootstrap.refetch;
  const {
    startCheckout: startBillingCheckout,
    openBillingPortal: openBillingPortalSession,
  } = useBillingSessionNavigation(organizationId);

  // The query is keyed by organization. Never retain a previous workspace's
  // entitlement in local state while a new bootstrap is pending or has failed.
  const status = bootstrapEnabled && !bootstrap.error ? bootstrap.data?.billingStatus : undefined;
  const subscription = useMemo(() => status ? toLegacySubscription(status) : null, [status]);
  const isLoading = bootstrapEnabled && bootstrap.isLoading;
  const error = bootstrapEnabled && bootstrap.error
    ? getErrorMessage(bootstrap.error, 'Failed to load subscription')
    : null;
  const refreshSubscription = useCallback(async () => {
    if (!bootstrapEnabled) return null;
    const result = await refetchBootstrap();
    return result.data?.billingStatus && !result.error ? toLegacySubscription(result.data.billingStatus) : null;
  }, [bootstrapEnabled, refetchBootstrap]);

  // Computed values
  const isTrialing = subscription?.status === 'trialing' && isFuture(subscription.trial?.endsAt);
  const inPaymentGrace = subscription?.status === 'past_due' && isFuture(subscription.graceEndsAt);
  const isSubscribed = Boolean(subscription?.tierLevel && (subscription?.status === 'active' || isTrialing || inPaymentGrace));
  const isPastDue = subscription?.status === 'past_due' || subscription?.status === 'unpaid';
  const isLapsed = Boolean(subscription) && !isSubscribed && subscription?.status !== 'none';
  const canManageBilling = Boolean(subscription?.hasBillingAccount)
    && subscription?.status !== 'none' && subscription?.status !== 'trialing'
    && (!organization?.role || organization.role === 'owner');
  const tierLevel = subscription?.tierLevel || 0;
  const planName = subscription?.planName || null;

  // Check if user has access to a feature
  const hasFeature = useCallback((feature: FeatureName): boolean => {
    if (!isSubscribed) return false;
    // Check subscription features first
    if (subscription?.features?.[feature]) {
      return true;
    }
    
    // Fall back to tier-based access
    const requiredTier = FEATURE_TIERS[feature] || 0;
    return tierLevel >= requiredTier;
  }, [isSubscribed, subscription, tierLevel]);

  // Check if feature requires upgrade
  const requiresUpgrade = useCallback((feature: FeatureName): boolean => {
    return !hasFeature(feature);
  }, [hasFeature]);

  // Get required tier for a feature
  const getRequiredTier = useCallback((feature: FeatureName): number => {
    return FEATURE_TIERS[feature] || 0;
  }, []);

  // Start checkout flow
  const startCheckout = useCallback(async (
    planName: 'starter' | 'unlimited' | 'pro',
    billingPeriod: 'monthly' | 'yearly'
  ) => {
    try {
      await startBillingCheckout(planName, billingPeriod);
    } catch (err: unknown) {
      console.error('Failed to start checkout:', err);
      throw new Error(getErrorMessage(err, 'Failed to start checkout'));
    }
  }, [startBillingCheckout]);

  const startSoloTrial = useCallback(async () => {
    const result = await billingApi.startSoloTrial();
    if (!result.success || !result.data) {
      throw new Error(result.error || 'Failed to start Solo trial');
    }
    queryClient.setQueryData<OrganizationBootstrap>(
      organizationBootstrapQueryKey(organizationId),
      (current) => current ? { ...current, billingStatus: result.data! } : current,
    );
    await queryClient.invalidateQueries({ queryKey: ['billing', 'usage', organizationId] });
  }, [organizationId, queryClient]);

  // Open billing portal
  const openBillingPortal = useCallback(async () => {
    try {
      await openBillingPortalSession();
    } catch (err: unknown) {
      console.error('Failed to open billing portal:', err);
      throw new Error(getErrorMessage(err, 'Failed to open billing portal'));
    }
  }, [openBillingPortalSession]);

  const stateValue: SubscriptionStateContextType = useMemo(() => ({
    subscription,
    isLoading,
    error,
    isSubscribed,
    isTrialing,
    isPastDue,
    isLapsed,
    canManageBilling,
    tierLevel,
    planName,
  }), [
    subscription,
    isLoading,
    error,
    isSubscribed,
    isTrialing,
    isPastDue,
    isLapsed,
    canManageBilling,
    tierLevel,
    planName,
  ]);

  const featuresValue: SubscriptionFeaturesContextType = useMemo(() => ({
    hasFeature,
    requiresUpgrade,
    getRequiredTier,
    refreshSubscription,
    startSoloTrial,
    startCheckout,
    openBillingPortal
  }), [
    hasFeature,
    requiresUpgrade,
    getRequiredTier,
    refreshSubscription,
    startSoloTrial,
    startCheckout,
    openBillingPortal
  ]);

  return (
    <SubscriptionStateContext.Provider value={stateValue}>
      <SubscriptionFeaturesContext.Provider value={featuresValue}>
        {children}
      </SubscriptionFeaturesContext.Provider>
    </SubscriptionStateContext.Provider>
  );
}

// Hook to use subscription context
export function useSubscriptionState() {
  const context = useContext(SubscriptionStateContext);
  if (!context) {
    throw new Error('useSubscriptionState must be used within a SubscriptionProvider');
  }
  return context;
}

/** A plan that has been paid for. A trial does not count, and neither does a page outside the app. */
export function useOnPaidPlan(): boolean {
  const context = useContext(SubscriptionStateContext);
  return Boolean(context?.isSubscribed && !context.isTrialing);
}

export function useSubscriptionFeatures() {
  const context = useContext(SubscriptionFeaturesContext);
  if (!context) {
    throw new Error('useSubscriptionFeatures must be used within a SubscriptionProvider');
  }
  return context;
}

export function useSubscription() {
  const state = useSubscriptionState();
  const features = useSubscriptionFeatures();
  return useMemo(() => ({ ...state, ...features }), [state, features]);
}

export default SubscriptionStateContext;
