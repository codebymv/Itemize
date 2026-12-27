import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { GqlExecutionContext } from '@nestjs/graphql';
import { RequestContextService } from '../request-context/request-context.service';
import { LaunchAccess } from './launch-access.service';
import { allowedAfterPlan, argumentRule, graphqlRule, onlyReads, requires, signupGated } from './operations';
import { assertInvited, environmentEnabled, preserving, runsTool, signupMode, unavailable } from './policy';

/**
 * Applies the product boundary to every root GraphQL field. It runs after the
 * session, CSRF, organization and plan guards, so those keep answering first.
 */
@Injectable()
export class LaunchGuard implements CanActivate {
  constructor(private readonly access: LaunchAccess, private readonly context: RequestContextService) {}

  async canActivate(execution: ExecutionContext): Promise<boolean> {
    if (execution.getType<string>() !== 'graphql') return true;
    const gql = GqlExecutionContext.create(execution);
    const info = gql.getInfo();
    const operation = info.fieldName as string;
    const current = this.context.current();
    const userId = current.identity?.userId;

    if (signupGated.has(operation) && userId && signupMode() === 'invite') {
      const email = await this.access.email(userId);
      if (!email) unavailable();
      assertInvited(email);
    }

    const rule = graphqlRule(execution.getClass().name, operation);
    if (rule === undefined) {
      // Unclassified. Refused unless the policy is switched to change nothing.
      if (preserving()) return true;
      unavailable();
    }
    if (rule === 'open' || rule === 'retained') return true;
    if (!requires(rule)) {
      if (!environmentEnabled(rule.visitor)) unavailable();
      return true;
    }

    const args = gql.getArgs<Record<string, any>>();
    const required = [...rule, ...argumentRule(operation, args)];
    const write = !onlyReads(info.operation.operation, operation);
    const early = LaunchAccess.withoutState(required, write);
    if (early !== undefined) {
      if (!early) unavailable();
      return true;
    }
    if (!userId) unavailable();

    const request = gql.getContext<{ req: { headers?: Record<string, unknown> } }>().req;
    const organizationId = current.organization?.organizationId
      ?? this.organizationArgument(execution.getClass().name, args)
      ?? this.selectedOrganization(request?.headers?.['x-organization-id']);
    const state = await this.access.state(request ?? current, userId, organizationId);
    if (!state) unavailable();
    if (LaunchAccess.permits(state, required, write)) return true;
    // Switching off asks for the people who may switch it on, and for nothing else.
    if (!allowedAfterPlan(operation, args) || !required.every((feature) => runsTool(state, feature))) unavailable();
    return true;
  }

  /** Organization operations name their target in an argument rather than a header. */
  private organizationArgument(resolver: string, args: Record<string, any>): number | undefined {
    if (resolver !== 'OrganizationsResolver') return undefined;
    return this.positiveInteger(args.organizationId ?? args.id);
  }

  private selectedOrganization(header: unknown): number | undefined {
    if (header === undefined || header === null || header === '') return undefined;
    return this.positiveInteger(Number(Array.isArray(header) ? header[0] : header));
  }

  private positiveInteger(value: unknown): number | undefined {
    if (value === undefined || value === null) return undefined;
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) unavailable();
    return value;
  }
}
