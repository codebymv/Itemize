import { createContext, useContext } from 'react';

/**
 * What the server offers this workspace, projected for navigation and
 * affordances. The server enforces the same policy; this only decides what to
 * show. A plan that is too low is handled by the subscription prompts, not here.
 */
export type LaunchAccess = {
  /** True when the named tool is offered to this workspace. */
  has: (name: string) => boolean;
  /** True when the in-app route behind `href` is offered to this workspace. */
  allows: (href: string) => boolean;
  /** True when the route's tool is switched on for this workspace and only a card on file is missing. */
  needsCard: (href: string) => boolean;
  /** True when only a card on file is missing for the named tool. */
  waiting: (name: string) => boolean;
  /** True when a workspace that buys `plan` gets the named tool, whether or not it has it now. */
  sold: (name: string, plan: 'starter' | 'unlimited') => boolean;
  /** Plans can be bought here, but only by the workspace owner. */
  ownerBuys: boolean;
  loading: boolean;
  error: boolean;
  /** The workspace is unrestricted and the app behaves as it always has. */
  legacy: boolean;
  /** The signed-in user may start a trial, create an organization or buy a plan. */
  invited: boolean;
  /** `preferred` when it is offered, otherwise the first landing page that is. */
  home: (preferred: string) => string;
  retry: () => void;
};

type Rule = string | readonly string[];

const INTEGRATIONS: readonly string[] = ['gleam', 'calendarSync', 'social', 'connect', 'workflows'];

/** First path segment of each authenticated route and the tool it belongs to. */
const ROUTES: Record<string, Rule> = {
  canvas: 'private',
  lists: 'private',
  contents: 'private',
  archive: 'private',
  'shared-items': 'sharing',
  settings: 'settings',
  preferences: 'settings',
  'organization-settings': 'settings',
  'payment-settings': 'invoices',
  dashboard: 'crm',
  contacts: 'crm',
  pipelines: 'pipeline',
  estimates: 'estimates',
  invoices: 'invoices',
  products: 'invoices',
  'recurring-invoices': 'recurring',
  calendars: 'booking',
  bookings: 'booking',
  'calendar-integrations': 'calendarSync',
  campaigns: 'campaigns',
  segments: 'campaigns',
  automations: 'workflows',
  forms: 'forms',
  pages: 'pages',
  'email-templates': 'messaging',
  inbox: 'messaging',
  'sms-templates': 'sms',
  'chat-widget': 'chat',
  social: 'social',
  reviews: 'reviews',
  'review-requests': 'reviews',
  'review-widgets': 'reviews',
  'reputation-settings': 'reviews',
  documents: 'signatures',
  signatures: 'signatures',
  templates: 'signatures',
};

/** Two-segment routes that belong to a different tool than their first segment. */
const NESTED_ROUTES: Record<string, Rule> = {
  'settings/integrations': INTEGRATIONS,
  'invoices/recurring': 'recurring',
  'invoices/payments': 'manualPayments',
};

/** Routes outside the workspace boundary: public pages, help and platform administration. */
const OPEN_ROOTS = new Set([
  '', 'home', 'help', 'status', 'legal', 'admin', 'login', 'register', 'verify-email',
  'forgot-password', 'reset-password', 'recover-account', 'invite', 'shared', 'sign',
  'estimate', 'invoice', 'f', 'form', 'book', 'p', 'review', 'r',
]);

/** Account pages that must stay reachable when the projection cannot be loaded. */
const ACCOUNT_ROOTS = new Set(['settings', 'preferences', 'organization-settings']);

const FLAGS = new Set(['legacy', 'invited']);

const LANDINGS = ['/canvas', '/dashboard', '/settings'];

const segments = (href: string): [string, string] => {
  const [path] = href.split(/[?#]/);
  const [root = '', sub = ''] = path.replace(/^\/+/, '').split('/');
  return [root, sub];
};

export function projectAccess(
  keys: readonly string[],
  loading = false,
  error = false,
  retry: () => void = () => {},
): LaunchAccess {
  const offered = new Set(keys);
  const legacy = offered.has('legacy');
  const has = (name: string) => (FLAGS.has(name) ? offered.has(name) : legacy || offered.has(name));
  const ruleFor = (root: string, sub: string): Rule | undefined => NESTED_ROUTES[`${root}/${sub}`] ?? ROUTES[root];
  const allows = (href: string) => {
    const [root, sub] = segments(href);
    if (OPEN_ROOTS.has(root) || legacy) return true;
    // Plan, cancellation, export and deletion live on the account page.
    if (root === 'settings' && sub !== 'integrations') return true;
    if (error && ACCOUNT_ROOTS.has(root) && sub !== 'integrations') return true;
    const rule = ruleFor(root, sub);
    if (!rule) return false;
    return typeof rule === 'string' ? has(rule) : rule.some(has);
  };
  // The server lists such a tool as `name:card`.
  const waiting = (name: string) => offered.has(`${name}:card`);
  const needsCard = (href: string) => {
    if (allows(href)) return false;
    const rule = ruleFor(...segments(href));
    if (!rule) return false;
    return typeof rule === 'string' ? waiting(rule) : rule.some(waiting);
  };
  // `name:studio` marks a tool that comes with Studio and no smaller plan.
  const sold = (name: string, plan: 'starter' | 'unlimited') => {
    const withStudio = offered.has(`${name}:studio`);
    return withStudio ? plan === 'unlimited' : has(name) || waiting(name);
  };
  // Until the projection is known the preferred page decides: its boundary shows the wait or the retry.
  const home = (preferred: string) => (loading || error || allows(preferred)
    ? preferred
    : LANDINGS.find(allows) ?? '/settings');
  return {
    has, allows, needsCard, waiting, sold, ownerBuys: offered.has('checkout:owner'),
    loading, error, legacy, invited: offered.has('invited'), home, retry,
  };
}

const everything: LaunchAccess = {
  has: () => true,
  allows: () => true,
  needsCard: () => false,
  waiting: () => false,
  sold: () => true,
  ownerBuys: false,
  loading: false,
  error: false,
  legacy: true,
  invited: true,
  home: (preferred) => preferred,
  retry: () => {},
};

// The application always mounts a provider. A component rendered on its own in
// a test sees an unrestricted workspace unless the test supplies a projection.
export const LaunchContext = createContext<LaunchAccess>(
  import.meta.env.MODE === 'test' ? everything : projectAccess([]),
);

export const useLaunch = (): LaunchAccess => useContext(LaunchContext);
