/**
 * The product boundary, as a list of named capabilities.
 *
 * `launchSet`  Neither spends the platform's money nor contacts anyone outside
 *              the workspace. On for a new organization when the environment's
 *              default set names it.
 * `pilots`     Off for every new organization. Switched on one organization
 *              at a time by an operator.
 * `gated`      The pilots that send to a real person or cost the platform
 *              money. They need a card on file as well, and the default set
 *              can never grant them.
 * `selfServable`  The pilots a customer can open alone, by buying a plan, when
 *              the environment names them. The rest need an enrollment.
 *
 * Organizations that existed before this policy keep what they had.
 */
export const launchSet = [
  'private', // lists, notes, categories, archive
  'settings', // profile, organization and business settings
  'export', // contact CSV export
  'crm', // contacts, tags, client tasks, dashboard, notifications
  'estimates', // author, edit, record approval, convert
  'invoices', // products, invoices, businesses, PDF
  'manualPayments', // record a payment received elsewhere
] as const;

export const pilots = [
  // Sends to a real person or costs the platform money.
  'estimateDelivery', // email an estimate to its recipient
  'invoiceDelivery', // email an invoice
  'recurring', // recurring invoice schedules
  'connect', // client collection, payment links
  'team', // invitations, roles, ownership transfer
  'booking', // calendars and the public booking page
  'calendarSync', // external calendar connection and sync
  'forms',
  'signatures',
  'workflows', // automations and inbound hooks
  'campaigns',
  'messaging', // contact email, templates, inbox
  'sms',
  'chat', // chat widget
  'social',
  'reviews', // review requests and embeds
  'ai', // suggestions inside a workspace
  // Approval only.
  'checkout', // buying a subscription, which is how a card gets on file
  'gleam',
  // Neither sends nor spends. The default set may name these.
  'workspaceExtras', // whiteboards, wireframes, frames, references, list-to-estimate
  'sharing', // read-only public links
  'vault',
  'pipeline', // deals and pipelines
  'bulk', // CSV import and bulk contact changes
  'analytics',
  'branding', // logo upload
  'pages',
] as const;

/** Has no organization, so it cannot be enrolled. It follows the environment alone. */
export const environmentOnly = ['visitorAssistant'] as const;

export type LaunchCapability = typeof launchSet[number];
export type PilotCapability = typeof pilots[number];
export type EnvironmentCapability = typeof environmentOnly[number];
/** A capability an organization can hold. */
export type Capability = LaunchCapability | PilotCapability;
export type AnyCapability = Capability | EnvironmentCapability;

export const capabilities: readonly Capability[] = [...launchSet, ...pilots];
export const everyCapability: readonly AnyCapability[] = [...capabilities, ...environmentOnly];

const names = new Set<string>(capabilities);
export const isCapability = (value: string): value is Capability => names.has(value);
export const isPilot = (value: AnyCapability): value is PilotCapability =>
  (pilots as readonly string[]).includes(value);

/** A card on file, on top of self-service or an enrollment. Never granted by the default set. */
export const gated: readonly Capability[] = [
  'estimateDelivery', 'invoiceDelivery', 'recurring', 'connect', 'team', 'booking', 'calendarSync', 'forms',
  'signatures', 'workflows', 'campaigns', 'messaging', 'sms', 'chat', 'social', 'reviews', 'ai',
];

/**
 * Gated tools in which something may still be waiting or running when a plan
 * ends. Their pages stay open then, to read and to cancel, pause or switch off.
 */
export const stoppable: readonly Capability[] = [
  'recurring', 'booking', 'calendarSync', 'signatures', 'workflows', 'campaigns', 'chat', 'social',
];

/** Enrollment without a card. Checkout is how a card gets on file. Never granted by the default set. */
export const approvalOnly: readonly Capability[] = ['checkout', 'gleam'];

/**
 * What a customer can open without anyone's approval. Adding a name here is a
 * decision that the tool is tested and supported for strangers.
 */
export const selfServable = ['checkout', 'estimateDelivery', 'invoiceDelivery', 'team'] as const satisfies readonly PilotCapability[];

/** Self-service sells these with Studio only. */
export const studioOnly: readonly Capability[] = ['team'];

/** What the environment's default set may name. */
export const defaultable: readonly Capability[] = capabilities.filter(
  (capability) => !gated.includes(capability) && !approvalOnly.includes(capability),
);

/** Usable without a paid plan, as they are today. */
export const freeTier: readonly Capability[] = [
  'private', 'settings', 'export', 'checkout', 'workspaceExtras', 'sharing', 'vault',
];

/** Only the organization's owner may use these. */
export const ownerOnly: readonly Capability[] = ['checkout'];

/**
 * Sends and commitments. Owner or admin only in a new organization. For `connect` that is asking a
 * client for a card payment: whose Stripe account it goes to is still for the owner alone.
 */
export const managerOnly: readonly Capability[] = [
  'estimateDelivery', 'invoiceDelivery', 'connect', 'recurring', 'team', 'signatures', 'workflows',
  'campaigns', 'messaging', 'sms', 'chat', 'social', 'reviews', 'calendarSync', 'gleam',
];
