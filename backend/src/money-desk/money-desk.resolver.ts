import { Args, Int, Query, Resolver } from '@nestjs/graphql';
import { OrganizationScoped, RequiresPlan } from '../common/metadata';
import { RequestContextService } from '../request-context/request-context.service';
import { MoneyDeskService } from './money-desk.service';
import { EstimateDesk, MoneyDesk } from './money-desk.types';

@RequiresPlan()
@Resolver()
export class MoneyDeskResolver {
  constructor(
    private readonly desk: MoneyDeskService,
    private readonly requestContext: RequestContextService,
  ) {}

  /** Who owes the business money, which emails came back, and which invoices weren't sent yet. */
  @OrganizationScoped()
  @Query(() => MoneyDesk)
  moneyDesk(
    @Args('customers', { type: () => Int, defaultValue: 8 }) customers: number,
    @Args('drafts', { type: () => Int, defaultValue: 5 }) drafts: number,
  ): Promise<MoneyDesk> {
    return this.desk.money(this.organizationId(), customers, drafts);
  }

  @OrganizationScoped()
  @Query(() => EstimateDesk)
  estimateDesk(@Args('limit', { type: () => Int, defaultValue: 5 }) limit: number): Promise<EstimateDesk> {
    return this.desk.estimates(this.organizationId(), limit);
  }

  private organizationId(): number {
    const organization = this.requestContext.current().organization;
    if (!organization) throw new Error('Verified organization context is unavailable');
    return organization.organizationId;
  }
}
