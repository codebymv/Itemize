import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { changesOverHttp } from '../launch/launch.interceptor';
import { OPEN_TO_VIEWER, refusedToReadOnly } from './read-only-member';

/**
 * Every way to change something, and what it means for a member who may only look.
 * One that is new is in none of these lists, so it fails here until somebody decides.
 */

/** Refused. They change what belongs to the workspace, or send for it. */
const WORKSPACE: Record<string, string[]> = {
  Billing: [
    'acknowledgeBillingTrialEnd', 'createBillingCheckoutSession', 'createBillingPortalSession',
    'startBillingSoloTrial',
  ],
  Bookings: ['cancelBooking', 'createBooking', 'rescheduleBooking'],
  CalendarIntegrations: ['disconnectCalendar', 'requestCalendarSync', 'updateCalendarConnection'],
  Calendars: [
    'createCalendar', 'deleteCalendar', 'deleteCalendarDateOverride', 'replaceCalendarAvailability',
    'updateCalendar', 'upsertCalendarDateOverride',
  ],
  CampaignDelivery: ['pauseCampaign', 'resumeCampaign', 'sendCampaign', 'sendCampaignTest'],
  Campaigns: [
    'createCampaign', 'deleteCampaign', 'duplicateCampaign', 'scheduleCampaign', 'unscheduleCampaign',
    'updateCampaign',
  ],
  ChatWidget: ['convertChatSession', 'createChatWidget', 'sendAgentChatMessage', 'updateChatWidget'],
  ClientTasks: ['createClientTask', 'transitionClientTask', 'updateClientTask'],
  Contacts: [
    'addContactActivity', 'bulkDeleteContacts', 'bulkUpdateContacts', 'createContact', 'deleteContact',
    'updateContact',
  ],
  Conversations: [
    'assignConversation', 'createConversation', 'markConversationRead', 'sendConversationMessage',
    'updateConversation',
  ],
  Deals: ['createDeal', 'deleteDeal', 'markDealLost', 'markDealWon', 'moveDeal', 'reopenDeal', 'updateDeal'],
  EmailTemplates: [
    'createEmailTemplate', 'createEmailTemplateDraft', 'deleteEmailTemplate', 'duplicateEmailTemplate',
    'publishEmailTemplate', 'saveEmailTemplateDraft', 'updateEmailTemplate',
  ],
  Estimates: [
    'convertEstimateToInvoice', 'createEstimate', 'deleteEstimate', 'recordManualEstimateApproval',
    'sendEstimate', 'updateEstimate',
  ],
  Forms: ['createForm', 'deleteForm', 'deleteFormSubmission', 'duplicateForm', 'replaceFormFields', 'updateForm'],
  GleamPairing: ['approveGleamPairing', 'createGleamPairing', 'disconnectGleamConnection'],
  InvoiceBusinesses: [
    'createInvoiceBusiness', 'deleteInvoiceBusiness', 'removeInvoiceBusinessLogo', 'updateInvoiceBusiness',
  ],
  InvoiceSettings: ['removeInvoiceSettingsLogo', 'updateInvoiceSettings'],
  Invoices: [
    'cancelInvoice', 'createInvoice', 'createInvoicePaymentLink', 'deleteInvoice', 'previewInvoiceEmail',
    'reopenInvoice', 'retryInvoiceDelivery', 'sendInvoice', 'updateInvoice',
  ],
  LandingPageVersions: [
    'createLandingPageVersion', 'deleteLandingPageVersion', 'publishLandingPageVersion',
    'restoreLandingPageVersion',
  ],
  LandingPages: [
    'addLandingPageSection', 'createLandingPage', 'deleteLandingPage', 'deleteLandingPageSection',
    'duplicateLandingPage', 'removeLandingPagePassword', 'reorderLandingPageSections',
    'replaceLandingPageSections', 'setLandingPagePassword', 'updateLandingPage', 'updateLandingPageSection',
  ],
  MessageDelivery: ['enqueueContactEmail', 'enqueueContactSms', 'sendEmailTemplateTest', 'sendSmsTemplateTest'],
  Payments: ['cancelRecordedPayment', 'recordInvoicePayment', 'recordPayment', 'refundPayment'],
  Pipelines: ['createPipeline', 'deletePipeline', 'updatePipeline'],
  Products: ['createProduct', 'deleteProduct', 'updateProduct'],
  RecurringInvoices: [
    'createRecurringInvoice', 'createRecurringInvoiceFromInvoice', 'deleteRecurringInvoice',
    'generateRecurringInvoiceNow', 'pauseRecurringInvoice', 'resumeRecurringInvoice', 'updateRecurringInvoice',
  ],
  ReputationConfiguration: [
    'createReputationWidget', 'deleteReputationPlatform', 'deleteReputationWidget', 'updateReputationSettings',
    'updateReputationWidget', 'upsertReputationPlatform',
  ],
  ReputationRequests: [
    'deleteReputationRequest', 'resendReputationRequest', 'sendBulkReputationRequests', 'sendReputationRequest',
  ],
  ReputationReviews: ['createReputationReview', 'deleteReputationReview', 'updateReputationReview'],
  Segments: ['createSegment', 'deleteSegment', 'recalculateSegment', 'updateSegment'],
  SignatureDelivery: [
    'retrySignatureDocument', 'scheduleSignatureReminders', 'sendSignatureDocument', 'sendSignatureReminder',
  ],
  SignatureDocuments: [
    'cancelSignatureDocument', 'createSignatureDocument', 'deleteSignatureDraft', 'removeSignatureDraftPdf',
    'updateSignatureDraft',
  ],
  SignatureTemplates: [
    'createSignatureTemplate', 'deleteSignatureTemplate', 'instantiateSignatureTemplate',
    'updateSignatureTemplate',
  ],
  SmsTemplates: ['createSmsTemplate', 'deleteSmsTemplate', 'duplicateSmsTemplate', 'updateSmsTemplate'],
  Social: ['disconnectSocialChannel', 'openSocialConversation', 'sendSocialMessage', 'updateSocialConversation'],
  StripeConnect: ['disconnectStripe', 'startStripeConnect'],
  Tags: ['createTag', 'deleteTag', 'updateTag'],
  WorkflowEnrollments: [
    'cancelWorkflowEnrollment', 'enrollContactInWorkflow', 'pauseWorkflowEnrollment',
    'resumeWorkflowEnrollment', 'retryWorkflowEnrollment',
  ],
  WorkflowExecution: ['reconcileWorkflowSmsSideEffect', 'retryWorkflowSideEffect'],
  Workflows: [
    'activateWorkflow', 'createWorkflow', 'deactivateWorkflow', 'deleteWorkflow', 'duplicateWorkflow',
    'updateWorkflow',
  ],
};

/** Allowed. They belong to the account and not to a workspace, so the role in one says nothing. */
const ACCOUNT: Record<string, string[]> = {
  AdminMfa: [
    'beginAdminMfaSetup', 'confirmAdminMfaSetup', 'lockAdminMfa', 'reauthenticateAdmin', 'recoverAdminMfa',
    'verifyAdminMfa',
  ],
  Ai: ['listSuggestions', 'noteSuggestions'],
  Auth: [
    'changePassword', 'deleteViewerAccount', 'updateViewerAvatar', 'updateViewerPreferences',
    'updateViewerProfile',
  ],
  Categories: ['createCategory', 'deleteCategory', 'updateCategory'],
  Onboarding: ['completeOnboardingStep', 'dismissOnboarding', 'markOnboardingSeen', 'resetOnboarding'],
  Organizations: [
    'acceptOrganizationInvitation', 'createOrganization', 'ensureDefaultOrganization', 'leaveOrganization',
    'selectOrganization',
  ],
  Vault: [
    'addWorkspaceVaultItem', 'addWorkspaceVaultItems', 'createWorkspaceVault', 'deleteWorkspaceVault',
    'deleteWorkspaceVaultItem', 'disableWorkspaceVaultSharing', 'enableWorkspaceVaultSharing',
    'migrateWorkspaceVaultToV2', 'removeWorkspaceVaultPassword', 'reorderWorkspaceVaultItems',
    'rewrapWorkspaceVault', 'setWorkspaceVaultPassword', 'updateWorkspaceVault', 'updateWorkspaceVaultItem',
  ],
  WorkspaceContent: [
    'batchCanvasPositions', 'createWorkspaceNote', 'createWorkspaceWhiteboard', 'createWorkspaceWireframe',
    'deleteWorkspaceList', 'deleteWorkspaceNote', 'deleteWorkspaceWhiteboard', 'deleteWorkspaceWireframe',
    'disableListSharing', 'disableNoteSharing', 'disableWhiteboardSharing', 'disableWireframeSharing',
    'enableListSharing', 'enableNoteSharing', 'enableWhiteboardSharing', 'enableWireframeSharing',
    'setWorkspaceContentArchived', 'updateWorkspaceList', 'updateWorkspaceNote', 'updateWorkspaceWhiteboard',
    'updateWorkspaceWireframe',
  ],
  WorkspaceFrames: ['createWorkspaceFrame', 'deleteWorkspaceFrame', 'updateWorkspaceFrame'],
};

/** These name their workspace in an argument, so each asks for the role itself (organizations.service.ts). */
const ADMINISTRATION = [
  'addOrganizationMember', 'createOrganizationInvitation', 'deleteOrganization', 'removeOrganizationMember',
  'resendOrganizationInvitation', 'revokeOrganizationInvitation', 'transferOrganizationOwnership',
  'updateOrganization', 'updateOrganizationMemberRole',
];

/** Routes outside GraphQL that carry a session. */
const ROUTES = {
  read: [
    'ContactTransfers.exportCsv', 'EstimatePdf.download', 'InvoicePdf.download', 'SignatureFiles.completedDocument',
    'SignatureFiles.documentSource', 'SignatureFiles.templateSource',
  ],
  // Connecting an account is a GET that leads to a change, and so is choosing among its calendars.
  change: [
    'CalendarOAuth.begin', 'CalendarOAuth.providerCalendars', 'ContactTransfers.importCsv', 'InvoiceLogoUploads.business',
    'InvoiceLogoUploads.settings', 'SignatureFiles.uploadDocument', 'SignatureFiles.uploadTemplate', 'SocialOAuth.connect',
  ],
};

/** What a browser can send over the realtime connection. Only the last one is seen by somebody else. */
const REALTIME = [
  'joinChatSession', 'joinOrgChat', 'joinOrgSocial', 'joinUserCanvas', 'joinUserNotifications', 'visitorTyping',
  'agentTyping',
];

const sourceRoot = path.resolve(__dirname, '..');
const filesEnding = (suffix: string, directory = sourceRoot): string[] => readdirSync(directory).flatMap((entry) => {
  const absolute = path.join(directory, entry);
  if (statSync(absolute).isDirectory()) return filesEnding(suffix, absolute);
  return entry.endsWith(suffix) ? [absolute] : [];
});
const decorators = (node: ts.Node) => (ts.canHaveDecorators(node) ? ts.getDecorators(node) ?? [] : []).map((decorator) => ({
  name: (ts.isCallExpression(decorator.expression) ? decorator.expression.expression : decorator.expression).getText(),
  text: decorator.expression.getText(),
}));

type Member = { owner: string; name: string; verb: string; scope: string };
const members = (suffix: string, verbs: string[]): Member[] => filesEnding(suffix).flatMap((file) => {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  return source.statements.filter(ts.isClassDeclaration).flatMap((owner) => owner.members.filter(ts.isMethodDeclaration).flatMap((method) => {
    const own = decorators(method);
    const verb = own.find(({ name }) => verbs.includes(name));
    if (!verb) return [];
    // The method's scope overrides the one of its class.
    const scope = [...own, ...decorators(owner)].find(({ name }) => /^(?:Public|\w+Scoped)$/.test(name))?.name ?? 'none';
    return [{
      owner: (owner.name?.text ?? '').replace(/(?:Resolver|Controller)$/, ''),
      name: verb.text.match(/name:\s*'(\w+)'/)?.[1] ?? method.name.getText(),
      verb: verb.name,
      scope,
    }];
  }));
});
const byOwner = (found: Member[]) => found.reduce<Record<string, string[]>>((all, { owner, name }) => {
  all[owner] = [...(all[owner] ?? []), name].sort();
  return all;
}, {});

const mutations = members('.resolver.ts', ['Mutation']);
const routes = members('.controller.ts', ['Get', 'Post', 'Put', 'Patch', 'Delete', 'Options', 'Head', 'All'])
  .filter(({ scope }) => scope === 'HttpSessionScoped');

describe('a member who may only look', () => {
  it('is refused every mutation of a workspace, except the ones named as open', () => {
    const scoped = mutations.filter(({ scope }) => scope === 'OrganizationScoped');
    expect(byOwner(scoped.filter(({ name }) => refusedToReadOnly('viewer', name)))).toEqual(WORKSPACE);
    expect(scoped.filter(({ name }) => !refusedToReadOnly('viewer', name)).map(({ name }) => name).sort())
      .toEqual([...OPEN_TO_VIEWER].sort());
  });

  it('keeps every other mutation in a list of its own', () => {
    const account = mutations.filter(({ scope }) => scope === 'AccountScoped');
    expect(byOwner(account.filter(({ name }) => !ADMINISTRATION.includes(name)))).toEqual(ACCOUNT);
    expect(account.map(({ name }) => name).filter((name) => ADMINISTRATION.includes(name)).sort()).toEqual(ADMINISTRATION);
    // What is left has no member to ask: nobody signed in, or somebody who runs Itemize.
    const left = new Set(mutations.map(({ scope }) => scope));
    expect([...left].sort()).toEqual(['AccountScoped', 'OrganizationScoped', 'PlatformAdminScoped', 'Public']);
  });

  it('is refused every route that changes something, and can use every one that reads', () => {
    const named = ({ owner, name }: Member) => `${owner}.${name}`;
    const changes = ({ verb, owner }: Member) => changesOverHttp(verb.toUpperCase(), `${owner}Controller`);
    expect(routes.filter((route) => !changes(route)).map(named).sort()).toEqual(ROUTES.read);
    expect(routes.filter(changes).map(named).sort()).toEqual(ROUTES.change);
  });

  it('has a place for every realtime event', () => {
    const source = readFileSync(path.join(sourceRoot, 'realtime-host/realtime-host.ts'), 'utf8');
    const events = [...source.matchAll(/(?:socket\.on\(|registerOrganizationJoin\(socket, )'(\w+)'/g)].map((match) => match[1]);
    expect(events.filter((event) => event !== 'disconnect').sort()).toEqual([...REALTIME].sort());
    expect(source).toContain("om.role <> 'viewer'");
  });

  it('is told from everybody else by the role alone', () => {
    expect(['viewer', 'VIEWER'].map((role) => refusedToReadOnly(role, 'deleteInvoice'))).toEqual([true, true]);
    expect(['owner', 'admin', 'member', undefined].map((role) => refusedToReadOnly(role, 'deleteInvoice'))).toEqual(Array(4).fill(false));
  });
});
