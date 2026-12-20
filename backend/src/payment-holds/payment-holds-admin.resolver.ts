import { UseGuards } from '@nestjs/common';
import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { AdminAccessGuard } from '../admin-operations/admin-access.guard';
import { CsrfProtected, PlatformAdminScoped } from '../common/metadata';
import { RequestContextService } from '../request-context/request-context.service';
import { PaymentHoldsService } from './payment-holds.service';
import { PaymentHold, ResolvePaymentHoldInput } from './payment-holds.types';

/** Platform administrators only. A workspace cannot release its own held payment. */
@UseGuards(AdminAccessGuard)
@PlatformAdminScoped()
@Resolver()
export class PaymentHoldsAdminResolver {
  constructor(private readonly holds: PaymentHoldsService, private readonly context: RequestContextService) {}

  @Query(() => [PaymentHold])
  adminPaymentHolds(
    @Args('status', { type: () => String, defaultValue: 'open' }) status: string,
  ): Promise<PaymentHold[]> {
    return this.holds.list(status);
  }

  @CsrfProtected()
  @Mutation(() => PaymentHold)
  resolveAdminPaymentHold(@Args('input') input: ResolvePaymentHoldInput): Promise<PaymentHold> {
    const identity = this.context.current().identity;
    if (!identity) throw new Error('Verified identity unavailable');
    return this.holds.resolve(identity.userId, input);
  }
}
