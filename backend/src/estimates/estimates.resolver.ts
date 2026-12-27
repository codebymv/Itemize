import { DocumentStatusSummary } from '../common/document-summary';
import { Args, Int, Mutation, Query, Resolver } from '@nestjs/graphql';
import { CsrfProtected, OrganizationScoped, RequiresPlan } from '../common/metadata';
import { PageInput } from '../common/pagination';
import { RequestContextService } from '../request-context/request-context.service';
import {
  CreateEstimateInput,
  EstimateFilterInput,
  UpdateEstimateInput,
} from './estimate.inputs';
import {
  DeleteEstimateResult,
  Estimate,
  EstimateConversionResult,
  EstimatePage,
} from './estimate.types';
import { EstimateEmailDeliveryService } from './estimate-email-delivery.service';
import { EstimateSendResult } from './estimate-email-delivery.types';
import { EstimatesService } from './estimates.service';

@RequiresPlan()
@Resolver(() => Estimate)
export class EstimatesResolver {
  constructor(
    private readonly estimates: EstimatesService,
    private readonly emailDelivery: EstimateEmailDeliveryService,
    private readonly requestContext: RequestContextService,
  ) {}

  @OrganizationScoped()
  @Query(() => [DocumentStatusSummary])
  estimateStatusSummary(): Promise<DocumentStatusSummary[]> {
    return this.estimates.statusSummary(this.organizationId());
  }

  @OrganizationScoped()
  @Query(() => EstimatePage, { name: 'estimates' })
  estimatePage(
    @Args('filter', { nullable: true }) filter?: EstimateFilterInput,
    @Args('page', { nullable: true }) page?: PageInput,
  ): Promise<EstimatePage> {
    return this.estimates.list(this.organizationId(), filter, page);
  }

  @OrganizationScoped()
  @Query(() => Estimate)
  estimate(@Args('id', { type: () => Int }) id: number): Promise<Estimate> {
    return this.estimates.get(this.organizationId(), id, this.userId());
  }

  @CsrfProtected()
  @OrganizationScoped()
  @Mutation(() => Estimate)
  createEstimate(
    @Args('input') input: CreateEstimateInput,
    @Args('idempotencyKey', { type: () => String }) idempotencyKey: string,
  ): Promise<Estimate> {
    return this.estimates.create(
      this.organizationId(),
      this.userId(),
      input,
      idempotencyKey,
    );
  }

  @CsrfProtected()
  @OrganizationScoped()
  @Mutation(() => Estimate)
  updateEstimate(
    @Args('id', { type: () => Int }) id: number,
    @Args('input') input: UpdateEstimateInput,
  ): Promise<Estimate> {
    return this.estimates.update(this.organizationId(), id, input);
  }

  @CsrfProtected()
  @OrganizationScoped()
  @Mutation(() => DeleteEstimateResult)
  deleteEstimate(
    @Args('id', { type: () => Int }) id: number,
  ): Promise<DeleteEstimateResult> {
    return this.estimates.delete(this.organizationId(), id);
  }

  @CsrfProtected()
  @OrganizationScoped()
  @Mutation(() => Estimate)
  recordManualEstimateApproval(
    @Args('id', { type: () => Int }) id: number,
    @Args('reason') reason: string,
  ): Promise<Estimate> {
    return this.estimates.recordManualApproval(this.organizationId(), id, this.userId(), reason);
  }

  @CsrfProtected()
  @OrganizationScoped()
  @Mutation(() => EstimateConversionResult)
  convertEstimateToInvoice(
    @Args('id', { type: () => Int }) id: number,
  ): Promise<EstimateConversionResult> {
    return this.estimates.convertToInvoice(
      this.organizationId(),
      id,
      this.userId(),
    );
  }

  @CsrfProtected()
  @OrganizationScoped()
  @Mutation(() => EstimateSendResult)
  sendEstimate(
    @Args('id', { type: () => Int }) id: number,
    @Args('idempotencyKey') idempotencyKey: string,
    @Args('validUntil', {
      type: () => String, nullable: true,
      description: 'A new last day, for an estimate that ran out without an answer. It goes out again under a new link.',
    }) validUntil?: string,
  ): Promise<EstimateSendResult> {
    return this.emailDelivery.send(
      this.organizationId(), this.userId(), id, idempotencyKey, validUntil ?? undefined,
    );
  }

  private organizationId(): number {
    const organization = this.requestContext.current().organization;
    if (!organization) throw new Error('Verified organization context is unavailable');
    return organization.organizationId;
  }

  private userId(): number {
    const identity = this.requestContext.current().identity;
    if (!identity) throw new Error('Verified identity context is unavailable');
    return identity.userId;
  }
}
