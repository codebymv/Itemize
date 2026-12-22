import { PLAN_TIER_ORDER, type Plan } from './subscription';

export const hasPlanAccess = (
  isSubscribed: boolean,
  tierLevel: number,
  requiredPlan: Plan,
): boolean =>
  isSubscribed && tierLevel >= PLAN_TIER_ORDER[requiredPlan];

/**
 * What a plan-gated route shows.
 *
 * `open`      the plan covers it.
 * `readOnly`  the trial or plan has ended. Everything made with it stays open to read and export.
 * `closed`    the plan does not cover it, or it would start a new record that could not be saved.
 */
export const planGate = (
  { isSubscribed, isLapsed, tierLevel }: { isSubscribed: boolean; isLapsed: boolean; tierLevel: number },
  requiredPlan: Plan,
  pathname: string,
): 'open' | 'readOnly' | 'closed' => {
  if (hasPlanAccess(isSubscribed, tierLevel, requiredPlan)) return 'open';
  return isLapsed && requiredPlan === 'starter' && !pathname.endsWith('/new') ? 'readOnly' : 'closed';
};

export const authenticatedHomePath = (isSubscribed: boolean): '/dashboard' | '/canvas' =>
  isSubscribed ? '/dashboard' : '/canvas';
