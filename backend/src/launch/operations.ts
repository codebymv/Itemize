import { Capability, EnvironmentCapability } from './capabilities';

/**
 * Where every GraphQL operation and HTTP route sits against the product boundary.
 *
 *   open      The launch policy does not apply. The operation's own guards do.
 *             Accounts, sessions, billing status and cancellation, platform
 *             administration, provider callbacks and links already issued to
 *             a recipient are open.
 *   retained  Stops, withdraws or removes something the organization already
 *             has. Never fenced, so a fenced tool can always be wound down.
 *   visitor   Has no organization. Follows the environment alone, under its own name.
 *   [..]      Every listed capability must be enabled for the organization.
 *
 * A query on a pilot is also answered for an organization that used to be
 * enrolled, so its history stays readable after enrollment ends.
 * Anything missing from these tables is refused, and a contract test fails
 * the build before that can ship.
 */
export type Rule = 'open' | 'retained' | { visitor: EnvironmentCapability } | readonly Capability[];

const need = (...names: Capability[]): readonly Capability[] => names;

/** True when the rule is a list of capabilities to check. */
export const requires = (rule: Rule): rule is readonly Capability[] => Array.isArray(rule);

type Classified = { default: Rule; operations?: Record<string, Rule> };

/** An organization can always stop, withdraw or remove what it has. */
const WINDS_DOWN = /^(?:delete|cancel|pause|disconnect|disable|revoke|remove|unschedule|deactivate|leave)[A-Z]/;

/** These expose or edit content rather than withdraw it, so they stay fenced. */
const NOT_A_WITHDRAWAL = new Set([
  'removeWorkspaceVaultPassword', 'removeLandingPagePassword', 'deleteCalendarDateOverride', 'deleteLandingPageSection',
]);

export const graphqlRules: Record<string, Classified> = {
  // Account, session and platform. Each keeps its own guards.
  Auth: { default: 'open' },
  AdminMfa: { default: 'open' },
  AdminEmailDelivery: { default: 'open' },
  AdminMessaging: { default: 'open' },
  AdminOperations: { default: 'open' },
  DeliveryReconciliation: { default: 'open' },
  LaunchAdmin: { default: 'open' },
  PaymentHoldsAdmin: { default: 'open' },
  Launch: { default: 'open' },
  Foundation: { default: 'open' },
  Notifications: { default: 'open' },
  Onboarding: { default: 'open' },
  GetStarted: { default: 'open' },
  Billing: { default: 'open', operations: { createBillingCheckoutSession: need('checkout') } },
  Organizations: {
    default: 'open',
    operations: {
      updateOrganization: need('settings'),
      addOrganizationMember: need('team'),
      createOrganizationInvitation: need('team'),
      resendOrganizationInvitation: need('team'),
      updateOrganizationMemberRole: need('team'),
      transferOrganizationOwnership: need('team'),
    },
  },
  IntegrationOverview: { default: need('settings') },

  // Private capture.
  Categories: { default: need('private') },
  WorkspaceContent: {
    default: need('private'),
    operations: {
      createWorkspaceWhiteboard: need('workspaceExtras'),
      updateWorkspaceWhiteboard: need('workspaceExtras'),
      createWorkspaceWireframe: need('workspaceExtras'),
      updateWorkspaceWireframe: need('workspaceExtras'),
      enableListSharing: need('sharing'),
      enableNoteSharing: need('sharing'),
      enableWhiteboardSharing: need('sharing'),
      enableWireframeSharing: need('sharing'),
    },
  },
  WorkspaceFrames: {
    default: need('workspaceExtras'),
    operations: { workspaceFrames: need('private') },
  },
  WorkspaceReferences: {
    default: need('workspaceExtras'),
    operations: { workspaceReferencesTo: need('private') },
  },
  Vault: {
    default: need('vault'),
    operations: {
      workspaceVaults: need('private'),
      enableWorkspaceVaultSharing: need('vault', 'sharing'),
    },
  },

  // Clients and follow-up.
  Contacts: {
    default: need('crm'),
    operations: { bulkUpdateContacts: need('crm', 'bulk'), bulkDeleteContacts: need('crm', 'bulk') },
  },
  Tags: { default: need('crm') },
  ClientTasks: { default: need('crm') },
  Deals: { default: need('pipeline') },
  Pipelines: { default: need('pipeline') },
  // The dashboard everyone opens on reads this one: figures of the workspace's own rows. Money is among them,
  // so it asks for the invoices and the payments too. The reports stay `analytics`.
  Analytics: { default: need('analytics'), operations: { dashboardAnalytics: need('crm', 'invoices', 'manualPayments') } },

  // Estimates, invoices and payments.
  Estimates: { default: need('estimates'), operations: { sendEstimate: need('estimates', 'estimateDelivery') } },
  SalesDocumentEditor: {
    default: need('invoices'),
    operations: { estimateEditorBootstrap: need('estimates') },
  },
  MoneyDesk: { default: need('invoices'), operations: { estimateDesk: need('estimates') } },
  Invoices: {
    default: need('invoices'),
    operations: {
      sendInvoice: need('invoices', 'invoiceDelivery'),
      retryInvoiceDelivery: need('invoices', 'invoiceDelivery'),
      createInvoicePaymentLink: need('invoices', 'connect'),
    },
  },
  Products: { default: need('invoices') },
  InvoiceBusinesses: { default: need('invoices') },
  InvoiceSettings: { default: need('invoices') },
  // A refund returns money already taken, so it outlives the tool that took it.
  Payments: { default: need('manualPayments'), operations: { refundPayment: 'retained' } },
  RecurringInvoicePreview: { default: need('recurring') },
  RecurringInvoices: { default: need('recurring') },
  StripeConnect: { default: need('connect') },

  // Scheduling, forms and pages.
  Bookings: { default: need('booking') },
  Calendars: { default: need('booking') },
  CalendarIntegrations: { default: need('calendarSync') },
  Forms: { default: need('forms') },
  LandingPages: { default: need('pages') },
  LandingPageVersions: { default: need('pages') },

  // Documents for signature.
  SignatureDocuments: { default: need('signatures') },
  SignatureTemplates: { default: need('signatures') },
  SignatureDelivery: { default: need('signatures') },

  // Automation and outreach.
  Workflows: { default: need('workflows') },
  WorkflowEnrollments: { default: need('workflows') },
  WorkflowExecution: { default: need('workflows') },
  Campaigns: { default: need('campaigns') },
  CampaignDelivery: { default: need('campaigns') },
  CampaignEditor: { default: need('campaigns') },
  CampaignRecipients: { default: need('campaigns') },
  Segments: { default: need('campaigns') },
  EmailTemplates: { default: need('messaging') },
  Conversations: { default: need('messaging') },
  MessageDelivery: {
    default: need('messaging'),
    operations: { enqueueContactSms: need('sms'), sendSmsTemplateTest: need('sms') },
  },
  SmsTemplates: { default: need('sms') },
  ChatWidget: { default: need('chat') },
  Social: { default: need('social') },
  ReputationConfiguration: { default: need('reviews') },
  ReputationReviews: { default: need('reviews') },
  ReputationRequests: { default: need('reviews') },

  // Assistants and integrations.
  Ai: {
    default: need('ai'),
    operations: { marketingChatToken: { visitor: 'visitorAssistant' }, marketingChatAsk: { visitor: 'visitorAssistant' } },
  },
  GleamPairing: { default: need('gleam') },
};

export function graphqlRule(resolver: string, operation: string): Rule | undefined {
  const classified = graphqlRules[resolver.replace(/Resolver$/, '')];
  if (!classified) return undefined;
  const explicit = classified.operations?.[operation];
  if (explicit) return explicit;
  if (classified.default !== 'open' && WINDS_DOWN.test(operation) && !NOT_A_WITHDRAWAL.has(operation)) return 'retained';
  return classified.default;
}

/**
 * What a workspace may still do after its trial or plan has ended: end what it
 * promised, give money back, and stop what keeps running. Making, sending,
 * changing and deleting need a plan.
 */
const AFTER_PLAN = new Set([
  'cancelBooking', 'cancelInvoice', 'cancelRecordedPayment', 'cancelSignatureDocument', 'cancelWorkflowEnrollment',
  'deactivateWorkflow', 'disconnectCalendar', 'disconnectSocialChannel', 'pauseCampaign', 'pauseRecurringInvoice',
  'pauseWorkflowEnrollment', 'refundPayment', 'unscheduleCampaign',
]);

/** The same operation edits as well. Only a request to switch off, with nothing else in it, counts. */
const SWITCHES_OFF: Record<string, [field: string, off: unknown]> = {
  updateChatWidget: ['isActive', false],
  updateLandingPage: ['status', 'draft'],
};

/** Mutations by form only: they draw what is asked for and store nothing, so a plan that has ended keeps them. */
const ONLY_DRAWS = new Set(['previewEmailTemplate']);

export const onlyReads = (kind: string | undefined, operation: string): boolean =>
  kind === 'query' || ONLY_DRAWS.has(operation);

export function allowedAfterPlan(operation: string, args: Record<string, any> = {}): boolean {
  if (AFTER_PLAN.has(operation)) return true;
  if (!Object.prototype.hasOwnProperty.call(SWITCHES_OFF, operation)) return false;
  const [field, off] = SWITCHES_OFF[operation];
  const fields = Object.keys(args.input ?? {});
  return fields.length === 1 && fields[0] === field && args.input[field] === off;
}

/** Capabilities an operation needs only for some arguments. */
export function argumentRule(operation: string, args: Record<string, any>): readonly Capability[] {
  if (operation === 'sendInvoice' && args.input?.includePaymentLink) return need('connect');
  if (operation === 'sendConversationMessage' && /sms/i.test(String(args.input?.channel ?? ''))) return need('sms');
  return [];
}

/** Operations that create an account's footing and so follow the signup mode. */
export const signupGated = new Set(['createOrganization', 'startBillingSoloTrial', 'createBillingCheckoutSession']);

/**
 * HTTP routes. Session routes are checked by the launch interceptor. Routes
 * with no session are either open by design or checked where they resolve the
 * organization, and the note beside each says which.
 */
export const httpRules: Record<string, Classified> = {
  // Session routes.
  ContactTransfers: { default: need('crm', 'bulk'), operations: { exportCsv: need('crm', 'export') } },
  InvoiceLogoUploads: { default: need('invoices', 'branding') },
  InvoicePdf: { default: need('invoices') },
  EstimatePdf: { default: need('estimates') },
  SignatureFiles: {
    default: need('signatures'),
    // Evidence for documents already sent stays downloadable.
    operations: { documentSource: 'retained', completedDocument: 'retained' },
  },
  CalendarOAuth: { default: need('calendarSync'), operations: { callback: 'open' } },
  SocialOAuth: { default: need('social'), operations: { callback: 'open' } },

  // Infrastructure and provider callbacks.
  Health: { default: 'open' },
  OperationalStatus: { default: 'open' },
  Docs: { default: 'open' },
  BackupReport: { default: 'open' },
  EmailWebhooks: { default: 'open' },
  SmsWebhooks: { default: 'open' },
  SocialWebhooks: { default: 'open' },
  SubscriptionWebhooks: { default: 'open' },
  InvoiceWebhooks: { default: 'open' },

  // Links already issued to a recipient, and opt-out.
  EstimatePublic: { default: 'open' },
  InvoiceLogoFiles: { default: 'open' },
  PublicSigning: { default: 'open' },
  InvoicePaymentResult: { default: 'open' },
  InvoicePaymentPage: { default: 'open' },
  CampaignUnsubscribe: { default: 'open' },

  // Publishers and integrations. Each checks the organization in its own query.
  PublicBookings: { default: 'open' },
  PublicForms: { default: 'open' },
  PublicLandingPages: { default: 'open' },
  PublicReputation: { default: 'open' },
  PublicSharing: { default: 'open' },
  ChatWidgetPublic: { default: 'open' },
  WorkflowWebhooks: { default: 'open' },
  GleamIntegration: { default: 'open' },
  GleamPairing: { default: 'open' },
  StripeConnect: { default: 'open' },
};

export function httpRule(controller: string, handler: string): Rule | undefined {
  const classified = httpRules[controller.replace(/Controller$/, '')];
  return classified ? classified.operations?.[handler] ?? classified.default : undefined;
}
