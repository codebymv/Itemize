import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { capabilities, Capability, environmentOnly, gated, stoppable } from './capabilities';
import { allowedAfterPlan, graphqlRule, graphqlRules, httpRule, httpRules, requires, signupGated } from './operations';

/**
 * Reads the source rather than a running application, so a resolver or a
 * controller added without a place in the product boundary fails the build.
 */
const sourceRoot = path.resolve(__dirname, '..');

const filesEnding = (suffix: string, directory = sourceRoot): string[] => readdirSync(directory).flatMap((entry) => {
  const absolute = path.join(directory, entry);
  if (statSync(absolute).isDirectory()) return filesEnding(suffix, absolute);
  return entry.endsWith(suffix) ? [absolute] : [];
});

const decorators = (node: ts.Node) => (ts.canHaveDecorators(node) ? ts.getDecorators(node) ?? [] : []);
const decoratorName = (decorator: ts.Decorator): string | null => {
  const expression = ts.isCallExpression(decorator.expression) ? decorator.expression.expression : decorator.expression;
  return ts.isIdentifier(expression) ? expression.text : null;
};
const named = (node: ts.Node, name: string) => decorators(node).find((decorator) => decoratorName(decorator) === name);

/** The schema name of a field: the `name` option when one is given, else the method name. */
const fieldName = (method: ts.MethodDeclaration, decorator: ts.Decorator): string => {
  if (ts.isCallExpression(decorator.expression)) {
    for (const argument of decorator.expression.arguments) {
      if (!ts.isObjectLiteralExpression(argument)) continue;
      for (const property of argument.properties) {
        if (ts.isPropertyAssignment(property) && property.name.getText() === 'name' && ts.isStringLiteral(property.initializer)) {
          return property.initializer.text;
        }
      }
    }
  }
  return method.name.getText();
};

type Member = { owner: string; name: string; kind: string; open: boolean };

const members = (suffix: string, classDecorator: string, memberDecorators: string[]): Member[] =>
  filesEnding(suffix).flatMap((file) => {
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    return source.statements.flatMap((statement) => {
      if (!ts.isClassDeclaration(statement) || !statement.name || !named(statement, classDecorator)) return [];
      const owner = statement.name.text;
      return statement.members.flatMap((member) => {
        if (!ts.isMethodDeclaration(member)) return [];
        const kind = memberDecorators.find((name) => named(member, name));
        if (!kind) return [];
        const name = classDecorator === 'Resolver' ? fieldName(member, named(member, kind)!) : member.name.getText();
        return [{ owner, name, kind, open: Boolean(named(member, 'Public') || named(statement, 'Public')) }];
      });
    });
  });

/** Every place outside this module that asks the policy's SQL predicate, with what it asks about. */
const predicateCalls = filesEnding('.ts')
  .filter((file) => !file.endsWith('.spec.ts') && path.dirname(file) !== __dirname)
  .flatMap((file) => [...readFileSync(file, 'utf8')
    .matchAll(/(eligibleOrganization|eligibleAccount|organizationEnabled)\(([^)]*)\)/g)]
    .map((call) => ({
      file: path.relative(sourceRoot, file).split(path.sep).join('/'),
      builder: call[1],
      literals: [...call[2].matchAll(/'([A-Za-z_.]+)'/g)].map((literal) => literal[1]),
    })));

const operations = members('.resolver.ts', 'Resolver', ['Query', 'Mutation']);
const routes = members('.controller.ts', 'Controller', ['Get', 'Post', 'Put', 'Patch', 'Delete', 'Head', 'Options']);
const key = (owner: string, suffix: string) => owner.replace(new RegExp(`${suffix}$`), '');

describe('product boundary classification', () => {
  it('finds the operations and routes it is meant to classify', () => {
    expect(operations.length).toBeGreaterThan(400);
    expect(routes.length).toBeGreaterThan(60);
  });

  it('gives every GraphQL operation a place in the boundary', () => {
    const unclassified = operations.filter((operation) => graphqlRule(operation.owner, operation.name) === undefined);
    expect(unclassified.map((operation) => `${operation.owner}.${operation.name}`)).toEqual([]);
  });

  it('gives every HTTP route a place in the boundary', () => {
    const unclassified = routes.filter((route) => httpRule(route.owner, route.name) === undefined);
    expect(unclassified.map((route) => `${route.owner}.${route.name}`)).toEqual([]);
  });

  it('names only resolvers, controllers, operations and handlers that exist', () => {
    const stale: string[] = [];
    const check = (table: typeof graphqlRules, found: Member[], suffix: string) => {
      for (const [owner, classified] of Object.entries(table)) {
        const present = found.filter((member) => key(member.owner, suffix) === owner);
        if (present.length === 0) stale.push(owner);
        for (const operation of Object.keys(classified.operations ?? {})) {
          if (!present.some((member) => member.name === operation)) stale.push(`${owner}.${operation}`);
        }
      }
    };
    check(graphqlRules, operations, 'Resolver');
    check(httpRules, routes, 'Controller');
    for (const operation of signupGated) {
      if (!operations.some((candidate) => candidate.name === operation && candidate.kind === 'Mutation')) stale.push(operation);
    }
    expect(stale).toEqual([]);
  });

  it('never asks an operation with no signed-in caller for an organization capability', () => {
    const impossible = operations
      .filter((operation) => operation.open)
      .filter((operation) => {
        const rule = graphqlRule(operation.owner, operation.name);
        return rule !== undefined && requires(rule);
      });
    expect(impossible.map((operation) => operation.name)).toEqual([]);
  });

  it('enforces every capability somewhere on the server', () => {
    const used = new Set<string>();
    const collect = (rule: ReturnType<typeof graphqlRule>) => {
      if (rule === undefined || rule === 'open' || rule === 'retained') return;
      if (requires(rule)) rule.forEach((capability) => used.add(capability));
      else used.add(rule.visitor);
    };
    operations.forEach((operation) => collect(graphqlRule(operation.owner, operation.name)));
    routes.forEach((route) => collect(httpRule(route.owner, route.name)));
    for (const file of filesEnding('.ts').filter((candidate) => !candidate.endsWith('.spec.ts'))) {
      const calls = readFileSync(file, 'utf8').matchAll(/(?:eligibleOrganization|eligibleAccount|organizationEnabled)\(([^)]*)\)/g);
      for (const call of calls) for (const literal of call[1].matchAll(/'([A-Za-z]+)'/g)) used.add(literal[1]);
    }
    const unused = [...capabilities, ...environmentOnly].filter((capability) => !used.has(capability));
    expect(unused).toEqual([]);
  });

  it('keeps the workers, callbacks and public routes that ask the same question under review', () => {
    // Where a queue is claimed, a public page is served or a provider returns, there is no signed-in
    // caller for the guard to judge, so the query itself asks the policy. Removing one is a decision.
    const asked: Record<string, string[]> = {};
    for (const call of predicateCalls) {
      const names = call.builder === 'organizationEnabled' ? call.literals : call.literals.slice(1);
      asked[call.file] = [...new Set([...(asked[call.file] ?? []), ...names])].sort();
    }
    expect(asked).toEqual({
      'admin-messaging/message-delivery.repository.ts': ['messaging', 'sms'],
      'bookings/bookings.repository.ts': ['workflows'],
      'calendar-oauth/calendar-oauth.repository.ts': ['calendarSync'],
      'calendar-sync-jobs/calendar-sync-jobs.service.ts': ['calendarSync'],
      'campaign-delivery/campaign-send.repository.ts': ['campaigns'],
      'campaign-delivery/campaign-test-email.repository.ts': ['campaigns'],
      'chat-widget-public/chat-widget-public.repository.ts': ['chat'],
      'contact-transfers/contact-transfers.repository.ts': ['workflows'],
      'contacts/contacts.repository.ts': ['workflows'],
      'deals/deals.repository.ts': ['workflows'],
      'estimates/estimates.repository.ts': ['estimateDelivery'],
      'gleam-integration/gleam-integration.guard.ts': ['gleam'],
      'gleam-integration/gleam-pairing.service.ts': ['gleam'],
      'invoice-jobs/invoice-jobs.service.ts': ['recurring'],
      'invoice-webhooks/invoice-webhooks.repository.ts': ['workflows'],
      'invoices/invoices.repository.ts': ['invoiceDelivery'],
      'payments/payments.repository.ts': ['workflows'],
      'public-bookings/public-bookings.repository.ts': ['booking', 'workflows'],
      'public-forms/public-forms.repository.ts': ['forms', 'workflows'],
      'public-landing-pages/public-landing-pages.repository.ts': ['pages'],
      'public-reputation/public-reputation.repository.ts': ['reviews'],
      'public-sharing/public-sharing.repository.ts': ['sharing', 'vault'],
      'public-signing/signature-completion-jobs.repository.ts': ['workflows'],
      // The organization rooms pass their capability, chat or social, as a variable.
      'realtime-host/realtime-host.ts': ['chat', 'sharing'],
      'recurring-invoices/recurring-invoices.repository.ts': ['recurring'],
      'reputation-requests/reputation-request-delivery.repository.ts': ['reviews', 'sms'],
      'signature-delivery/signature-delivery-jobs.repository.ts': ['signatures'],
      'social-oauth/social-oauth.repository.ts': ['social'],
      'social/social.repository.ts': ['social'],
      'stripe-connect/stripe-connect.service.ts': ['connect'],
      'workflow-jobs/workflow-enrollment-jobs.repository.ts': ['workflows'],
      'workflow-jobs/workflow-side-effect-jobs.repository.ts': ['sms', 'workflows'],
      'workflow-jobs/workflow-trigger-jobs.repository.ts': ['workflows'],
      'workflow-webhooks/workflow-webhooks.service.ts': ['workflows'],
    });
  });

  it('keeps under review what a client can still use after the plan of the business has ended', () => {
    // Everything else on a public page asks `eligibleOrganization` or is written down in the rules.
    const open = filesEnding('.ts').filter((file) => !file.endsWith('.spec.ts')).flatMap((file) =>
      [...readFileSync(file, 'utf8').matchAll(/alreadySent\('([A-Za-z]+)'\)/g)]
        .map(([, capability]) => `${file.replace(/\\/g, '/').split('/src/')[1]}: ${capability}`));
    expect(open).toEqual([
      'invoices/invoice-payment-page.repository.ts: connect',
      // An email with the pay button, before it is due and while it is being claimed.
      'invoices/invoices.repository.ts: connect', 'invoices/invoices.repository.ts: connect',
    ]);
  });

  it('never hands the predicate a column name that its own tables could answer to', () => {
    // The predicate is a subquery. A bare column there is read as the subquery's own when it has one
    // of that name, and the test then passes for everyone. The organizations table has no
    // organization_id, so that one bare name is safe. Anything else must carry its alias.
    const selectors = predicateCalls.filter((call) => call.builder !== 'organizationEnabled');
    expect(selectors.length).toBeGreaterThan(60);
    const unsafe = selectors.filter((call) => {
      const selector = call.literals[0] ?? '';
      const qualified = /^[a-z_]+\.[a-z_]+$/.test(selector) && !/^launch_/.test(selector);
      return call.builder === 'eligibleAccount' ? !qualified : !qualified && selector !== 'organization_id';
    });
    expect(unsafe.map((call) => `${call.file}: ${call.literals[0]}`)).toEqual([]);
  });

  it('keeps the list of operations that are never fenced under review', () => {
    // Each of these stops, withdraws or removes something the organization
    // already has. Adding to this list is a decision, not a side effect of a name.
    const retained = operations
      .filter((operation) => graphqlRule(operation.owner, operation.name) === 'retained')
      .map((operation) => operation.name).sort();
    expect(retained).toEqual([
      'cancelBooking', 'cancelInvoice', 'cancelRecordedPayment', 'cancelSignatureDocument', 'cancelWorkflowEnrollment', 'deactivateWorkflow', 'deleteCalendar',
      'deleteCampaign', 'deleteCategory', 'deleteContact', 'deleteDeal', 'deleteEmailTemplate', 'deleteEstimate',
      'deleteForm', 'deleteFormSubmission', 'deleteInvoice', 'deleteInvoiceBusiness', 'deleteLandingPage',
      'deleteLandingPageVersion', 'deletePipeline', 'deleteProduct', 'deleteRecurringInvoice',
      'deleteReputationPlatform', 'deleteReputationRequest', 'deleteReputationReview', 'deleteReputationWidget',
      'deleteSegment', 'deleteSignatureDraft', 'deleteSignatureTemplate', 'deleteSmsTemplate', 'deleteTag',
      'deleteWorkflow', 'deleteWorkspaceFrame', 'deleteWorkspaceList', 'deleteWorkspaceNote', 'deleteWorkspaceVault',
      'deleteWorkspaceVaultItem', 'deleteWorkspaceWhiteboard', 'deleteWorkspaceWireframe', 'disableListSharing',
      'disableNoteSharing', 'disableWhiteboardSharing', 'disableWireframeSharing', 'disableWorkspaceVaultSharing',
      'disconnectCalendar', 'disconnectGleamConnection', 'disconnectSocialChannel', 'disconnectStripe',
      'pauseCampaign', 'pauseRecurringInvoice', 'pauseWorkflowEnrollment', 'refundPayment',
      'removeInvoiceBusinessLogo', 'removeInvoiceSettingsLogo', 'removeSignatureDraftPdf', 'unscheduleCampaign',
    ]);
  });

  it('keeps the list of what still works after a plan has ended under review', () => {
    // The owner's decision: cancel, pause, refund, switch off, take offline. Nothing that makes, sends or deletes.
    const allowed = operations.filter(({ name }) => allowedAfterPlan(name)).map(({ name }) => name).sort();
    expect(allowed).toEqual([
      'cancelBooking', 'cancelInvoice', 'cancelRecordedPayment', 'cancelSignatureDocument', 'cancelWorkflowEnrollment',
      'deactivateWorkflow', 'disconnectCalendar', 'disconnectSocialChannel', 'pauseCampaign', 'pauseRecurringInvoice',
      'pauseWorkflowEnrollment', 'refundPayment', 'unscheduleCampaign',
    ]);
    // None of them is fenced for a tool this workspace may not use any more.
    expect(operations.filter(({ owner, name }) => allowedAfterPlan(name) && graphqlRule(owner, name) !== 'retained')).toEqual([]);
  });

  it('keeps the pages open on which a workspace without a plan can still stop something', () => {
    const tools = operations
      .filter(({ name }) => allowedAfterPlan(name) || name === 'updateChatWidget' || name === 'updateLandingPage')
      .flatMap(({ owner }) => graphqlRules[owner.replace(/Resolver$/, '')].default as readonly Capability[]);
    expect([...new Set(tools)].filter((tool) => gated.includes(tool)).sort()).toEqual([...stoppable].sort());
  });

  it('lets a chat window or a page go off after a plan has ended, and nothing else be changed with it', () => {
    expect(allowedAfterPlan('updateChatWidget', { input: { isActive: false } })).toBe(true);
    expect(allowedAfterPlan('updateLandingPage', { id: 4, input: { status: 'draft' } })).toBe(true);
    for (const [name, input] of [
      ['updateChatWidget', { isActive: true }], ['updateChatWidget', {}], ['updateChatWidget', undefined],
      ['updateChatWidget', { isActive: false, welcomeTitle: 'Hello' }], ['updateChatWidget', { isActive: null }],
      ['updateLandingPage', { status: 'published' }], ['updateLandingPage', { status: 'draft', name: 'New' }],
      ['updateForm', { status: 'draft' }], ['toString', { status: 'draft' }],
    ] as const) expect([name, input, allowedAfterPlan(name, { input })]).toEqual([name, input, false]);
  });

  it('fences every way of sending to a real person behind its own capability', () => {
    const needs = (owner: string, name: string): readonly Capability[] => {
      const rule = graphqlRule(owner, name);
      return rule !== undefined && requires(rule) ? rule : [];
    };
    expect(needs('EstimatesResolver', 'sendEstimate')).toContain('estimateDelivery');
    expect(needs('InvoicesResolver', 'sendInvoice')).toContain('invoiceDelivery');
    expect(needs('InvoicesResolver', 'retryInvoiceDelivery')).toContain('invoiceDelivery');
    expect(needs('InvoicesResolver', 'createInvoicePaymentLink')).toContain('connect');
    expect(needs('OrganizationsResolver', 'createOrganizationInvitation')).toEqual(['team']);
    expect(needs('MessageDeliveryResolver', 'enqueueContactSms')).toEqual(['sms']);
    expect(needs('AiResolver', 'listSuggestions')).toEqual(['ai']);
    expect(graphqlRule('AiResolver', 'marketingChatAsk')).toEqual({ visitor: 'visitorAssistant' });
    expect(graphqlRule('AiResolver', 'marketingChatToken')).toEqual({ visitor: 'visitorAssistant' });
  });
});
