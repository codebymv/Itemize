import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RequestContextService } from '../request-context/request-context.service';
import { BillingEntitlementService } from './billing-entitlement.service';
import { GraphqlEntitlementGuard } from './graphql-entitlement.guard';

describe('GraphqlEntitlementGuard', () => {
  const reflector = { getAllAndOverride: jest.fn() };
  const entitlements = { assertPlan: jest.fn() };
  const requestContext = { current: jest.fn() };
  const guard = new GraphqlEntitlementGuard(
    reflector as unknown as Reflector,
    entitlements as unknown as BillingEntitlementService,
    requestContext as unknown as RequestContextService,
  );
  const request = (operation: string, fieldName = 'updateContact', args = {}) => ({
    getType: () => 'graphql',
    getHandler: () => function handler() {},
    getClass: () => class Resolver {},
    getArgs: () => [undefined, args, {}, { operation: { operation }, fieldName }],
  } as unknown as ExecutionContext);
  const context = request('mutation');

  beforeEach(() => jest.clearAllMocks());

  it('skips resolvers without a plan requirement', async () => {
    reflector.getAllAndOverride.mockReturnValue(undefined);

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(entitlements.assertPlan).not.toHaveBeenCalled();
  });

  it('enforces the declared tier for the verified organization', async () => {
    reflector.getAllAndOverride.mockReturnValue('unlimited');
    requestContext.current.mockReturnValue({
      organization: { organizationId: 42, organizationRole: 'OWNER' },
    });
    entitlements.assertPlan.mockResolvedValue(undefined);

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(entitlements.assertPlan).toHaveBeenCalledWith(42, 'unlimited', { read: false, stops: false });
    await expect(guard.canActivate(request('query'))).resolves.toBe(true);
    expect(entitlements.assertPlan).toHaveBeenLastCalledWith(42, 'unlimited', { read: true, stops: false });
    // Draws an email and stores nothing.
    await guard.canActivate(request('mutation', 'previewEmailTemplate'));
    expect(entitlements.assertPlan).toHaveBeenLastCalledWith(42, 'unlimited', { read: true, stops: false });
    await guard.canActivate(request('mutation', 'pauseRecurringInvoice', { id: 1 }));
    expect(entitlements.assertPlan).toHaveBeenLastCalledWith(42, 'unlimited', { read: false, stops: true });
    await guard.canActivate(request('mutation', 'updateChatWidget', { input: { isActive: false } }));
    expect(entitlements.assertPlan).toHaveBeenLastCalledWith(42, 'unlimited', { read: false, stops: true });
  });

  it('fails closed when plan metadata is used without organization scope', async () => {
    reflector.getAllAndOverride.mockReturnValue('starter');
    requestContext.current.mockReturnValue({});

    await expect(guard.canActivate(context)).rejects.toMatchObject({
      extensions: { code: 'ORGANIZATION_REQUIRED' },
    });
  });
});
