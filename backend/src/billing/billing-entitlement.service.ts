import { Inject, Injectable } from '@nestjs/common';
import { Pool } from 'pg';
import { RequiredPlan } from '../common/metadata';
import { itemizeGraphqlError } from '../common/graphql-error';
import { PG_POOL } from '../database/database.module';
import { RequestContextService } from '../request-context/request-context.service';
import { hasLapsed, hasPlanEntitlement, PaidEntitlementState } from './billing-entitlement';

@Injectable()
export class BillingEntitlementService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly requestContext: RequestContextService,
  ) {}

  /**
   * `read` is for a request that changes nothing: a lapsed customer keeps their own records.
   * `stops` is for one that ends or stops something they still have.
   */
  async assertPlan(
    organizationId: number,
    requiredPlan: RequiredPlan,
    { read = false, stops = false }: { read?: boolean; stops?: boolean } = {},
  ): Promise<void> {
    const state = await this.state(organizationId);
    if (hasPlanEntitlement(state, requiredPlan)) return;
    if (read && requiredPlan === 'starter' && hasLapsed(state)) return;
    if (stops && hasLapsed(state)) return;

    throw itemizeGraphqlError(
      requiredPlan === 'starter' && hasLapsed(state)
        ? 'Your plan has ended. You can still open and export everything, cancel, pause, refund and switch things off. Choose a plan in Settings to make other changes.'
        : `This feature requires the ${this.displayName(requiredPlan)} plan or higher`,
      'FORBIDDEN',
      {
        reason: 'SUBSCRIPTION_REQUIRED',
        plan: state.plan ?? 'free',
        requiredPlan,
      },
    );
  }

  private async state(organizationId: number): Promise<PaidEntitlementState> {
    const context = this.requestContext.current();
    if (context.entitlement?.organizationId === organizationId) {
      return {
        plan: context.entitlement.plan,
        subscription_status: context.entitlement.subscriptionStatus,
        trial_ends_at: context.entitlement.trialEndsAt,
        subscription_grace_ends_at: context.entitlement.graceEndsAt,
      };
    }

    const result = await this.pool.query<PaidEntitlementState>(
      `SELECT plan, subscription_status, trial_ends_at, subscription_grace_ends_at
       FROM organizations
       WHERE id = $1`,
      [organizationId],
    );
    const state = result.rows[0];
    if (!state) {
      throw itemizeGraphqlError('Organization not found', 'NOT_FOUND');
    }

    context.entitlement = {
      organizationId,
      plan: state.plan,
      subscriptionStatus: state.subscription_status,
      trialEndsAt: state.trial_ends_at,
      graceEndsAt: state.subscription_grace_ends_at,
    };
    return state;
  }

  private displayName(plan: RequiredPlan): string {
    if (plan === 'starter') return 'Solo';
    if (plan === 'unlimited') return 'Studio';
    return 'Studio+';
  }
}
