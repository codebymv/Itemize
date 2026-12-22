import { describe, expect, it } from 'vitest';
import { projectAccess } from './launch-access';

const LAUNCH_SET = ['private', 'settings', 'export', 'crm', 'estimates', 'invoices', 'manualPayments'];

describe('projectAccess', () => {
  it('allows the offered routes, their sub-routes and their deep links', () => {
    const access = projectAccess(LAUNCH_SET);

    for (const href of [
      '/canvas',
      '/contents',
      '/lists',
      '/archive',
      '/dashboard',
      '/contacts',
      '/contacts/42',
      '/estimates',
      '/estimates/new',
      '/estimates/7?tab=preview',
      '/invoices',
      '/invoices/12',
      '/invoices/new#items',
      '/invoices/payments',
      '/products',
      '/payment-settings',
      '/preferences',
      '/organization-settings',
    ]) {
      expect(access.allows(href), href).toBe(true);
    }
  });

  it('refuses routes of tools that are not offered, including deep links', () => {
    const access = projectAccess(LAUNCH_SET);

    for (const href of [
      '/shared-items',
      '/pipelines',
      '/pipelines/3',
      '/calendars',
      '/bookings/9',
      '/calendar-integrations',
      '/campaigns',
      '/campaigns/5/edit',
      '/segments',
      '/automations',
      '/automations/new',
      '/forms',
      '/pages/2',
      '/email-templates',
      '/inbox',
      '/sms-templates',
      '/chat-widget',
      '/social',
      '/reviews',
      '/review-requests',
      '/review-widgets',
      '/reputation-settings',
      '/documents',
      '/documents/8',
      '/signatures',
      '/templates',
    ]) {
      expect(access.allows(href), href).toBe(false);
    }
  });

  it('gives a nested route its own tool', () => {
    const launch = projectAccess(LAUNCH_SET);
    expect(launch.allows('/invoices/recurring')).toBe(false);
    expect(launch.allows('/recurring-invoices')).toBe(false);
    expect(launch.allows('/invoices/payments')).toBe(true);

    const withoutPayments = projectAccess(['invoices', 'recurring']);
    expect(withoutPayments.allows('/invoices')).toBe(true);
    expect(withoutPayments.allows('/invoices/payments')).toBe(false);
    expect(withoutPayments.allows('/invoices/recurring')).toBe(true);
    expect(withoutPayments.allows('/recurring-invoices/4')).toBe(true);
  });

  it('opens the integrations page when any connection is offered', () => {
    expect(projectAccess(LAUNCH_SET).allows('/settings/integrations')).toBe(false);

    for (const tool of ['gleam', 'calendarSync', 'social', 'connect', 'workflows']) {
      expect(projectAccess([...LAUNCH_SET, tool]).allows('/settings/integrations'), tool).toBe(true);
    }
  });

  it('keeps public, help, status, legal and administration routes open', () => {
    const access = projectAccess([]);

    for (const href of ['/', '/home', '/help', '/help/!billing', '/status', '/legal/terms', '/admin', '/admin/users']) {
      expect(access.allows(href), href).toBe(true);
    }
  });

  it('refuses a workspace route it does not know', () => {
    expect(projectAccess(LAUNCH_SET).allows('/something-new')).toBe(false);
    expect(projectAccess(LAUNCH_SET).allows('/something-new/1')).toBe(false);
  });

  it('allows everything in an unrestricted workspace', () => {
    const access = projectAccess(['legacy']);

    expect(access.legacy).toBe(true);
    for (const href of ['/campaigns', '/automations/new', '/settings/integrations', '/invoices/recurring', '/something-new']) {
      expect(access.allows(href), href).toBe(true);
    }
    expect(access.has('signatures')).toBe(true);
    expect(access.has('workspaceExtras')).toBe(true);
  });

  it('reads the two flags as given, even in an unrestricted workspace', () => {
    const access = projectAccess(['legacy']);
    expect(access.has('legacy')).toBe(true);
    expect(access.invited).toBe(false);
    expect(access.has('invited')).toBe(false);

    const invited = projectAccess([...LAUNCH_SET, 'invited']);
    expect(invited.legacy).toBe(false);
    expect(invited.has('legacy')).toBe(false);
    expect(invited.invited).toBe(true);
  });

  it('does not treat a tool that still waits for a card on file as offered, and says which routes wait', () => {
    const access = projectAccess([...LAUNCH_SET, 'recurring:card', 'booking:card']);

    expect(access.has('recurring')).toBe(false);
    expect(access.allows('/invoices/recurring')).toBe(false);
    expect(access.needsCard('/invoices/recurring')).toBe(true);
    expect(access.needsCard('/recurring-invoices/4')).toBe(true);
    expect(access.needsCard('/calendars')).toBe(true);
    expect(access.needsCard('/bookings/9?tab=upcoming')).toBe(true);
  });

  it('asks for a card only where that is the one thing missing', () => {
    const access = projectAccess([...LAUNCH_SET, 'booking:card']);

    expect(access.needsCard('/campaigns')).toBe(false);
    expect(access.needsCard('/invoices')).toBe(false);
    expect(access.needsCard('/settings')).toBe(false);
    expect(access.needsCard('/help')).toBe(false);
    expect(access.needsCard('/something-new')).toBe(false);
    expect(projectAccess(['legacy']).needsCard('/calendars')).toBe(false);
    expect(projectAccess([...LAUNCH_SET, 'booking']).needsCard('/calendars')).toBe(false);
  });

  it('asks for a card on the integrations page when a connection waits for one and none is offered', () => {
    expect(projectAccess([...LAUNCH_SET, 'calendarSync:card']).needsCard('/settings/integrations')).toBe(true);
    expect(projectAccess([...LAUNCH_SET, 'calendarSync:card', 'gleam']).needsCard('/settings/integrations')).toBe(false);
  });

  it('keeps the account page reachable whatever is offered', () => {
    for (const access of [projectAccess([]), projectAccess([], true), projectAccess([], false, true)]) {
      expect(access.allows('/settings')).toBe(true);
      expect(access.allows('/settings?section=plans')).toBe(true);
    }
    expect(projectAccess([]).allows('/preferences')).toBe(false);
    expect(projectAccess([]).allows('/organization-settings')).toBe(false);
  });

  it('fails closed for tools but keeps account pages when the answer could not be loaded', () => {
    const access = projectAccess([], false, true);

    expect(access.error).toBe(true);
    expect(access.allows('/preferences')).toBe(true);
    expect(access.allows('/organization-settings')).toBe(true);
    expect(access.allows('/settings/integrations')).toBe(false);
    expect(access.allows('/contacts')).toBe(false);
    expect(access.allows('/canvas')).toBe(false);
    expect(access.allows('/help')).toBe(true);
  });

  it('lands on the preferred page when it is offered and on the first offered page otherwise', () => {
    expect(projectAccess(LAUNCH_SET).home('/dashboard')).toBe('/dashboard');
    expect(projectAccess(['private', 'settings']).home('/dashboard')).toBe('/canvas');
    expect(projectAccess(['crm']).home('/canvas')).toBe('/dashboard');
    expect(projectAccess([]).home('/dashboard')).toBe('/settings');
    expect(projectAccess(['legacy']).home('/contents')).toBe('/contents');
  });

  it('keeps the preferred landing page while the answer is unknown', () => {
    expect(projectAccess([], true).home('/dashboard')).toBe('/dashboard');
    expect(projectAccess([], false, true).home('/canvas')).toBe('/canvas');
  });
});

describe('what a plan would add', () => {
  const offered = projectAccess([...LAUNCH_SET, 'estimateDelivery:card', 'team:studio', 'checkout']);

  it('knows a tool that waits only for a card', () => {
    expect(offered.has('estimateDelivery')).toBe(false);
    expect(offered.waiting('estimateDelivery')).toBe(true);
    expect(offered.waiting('team')).toBe(false);
  });

  it('credits a Studio tool to Studio only, also once the workspace has it', () => {
    for (const access of [offered, projectAccess([...LAUNCH_SET, 'team', 'team:studio'])]) {
      expect(access.sold('team', 'starter')).toBe(false);
      expect(access.sold('team', 'unlimited')).toBe(true);
    }
    expect(offered.sold('estimateDelivery', 'starter')).toBe(true);
    expect(offered.sold('signatures', 'unlimited')).toBe(false);
  });

  it('knows when only the owner can buy', () => {
    expect(offered.ownerBuys).toBe(false);
    expect(projectAccess([...LAUNCH_SET, 'checkout:owner']).ownerBuys).toBe(true);
  });
});
