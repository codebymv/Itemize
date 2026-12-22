import { describe, expect, it } from 'vitest';
import { authenticatedHomePath, hasPlanAccess, planGate } from './entitlements';

describe('plan access', () => {
  it('keeps Free and inactive organizations in the workspace', () => {
    expect(hasPlanAccess(false, 0, 'starter')).toBe(false);
    expect(hasPlanAccess(false, 2, 'starter')).toBe(false);
    expect(authenticatedHomePath(false)).toBe('/canvas');
  });

  it('allows a live subscription at or above the required tier', () => {
    expect(hasPlanAccess(true, 1, 'starter')).toBe(true);
    expect(hasPlanAccess(true, 1, 'unlimited')).toBe(false);
    expect(hasPlanAccess(true, 2, 'unlimited')).toBe(true);
    expect(authenticatedHomePath(true)).toBe('/dashboard');
  });
});

describe('planGate', () => {
  const paid = { isSubscribed: true, isLapsed: false, tierLevel: 1 };
  const lapsed = { isSubscribed: false, isLapsed: true, tierLevel: 1 };
  const free = { isSubscribed: false, isLapsed: false, tierLevel: 0 };

  it('keeps client work readable after a trial or plan ends', () => {
    expect(planGate(paid, 'starter', '/estimates/new')).toBe('open');
    expect(planGate(lapsed, 'starter', '/estimates')).toBe('readOnly');
    expect(planGate(lapsed, 'starter', '/invoices/12')).toBe('readOnly');
  });

  it('does not open a blank record that could not be saved, or a tool of a larger plan', () => {
    expect(planGate(lapsed, 'starter', '/estimates/new')).toBe('closed');
    expect(planGate(lapsed, 'unlimited', '/social')).toBe('closed');
    expect(planGate(paid, 'unlimited', '/social')).toBe('closed');
  });

  it('sends a workspace that never had a plan to the plans', () => {
    expect(planGate(free, 'starter', '/estimates')).toBe('closed');
  });
});
