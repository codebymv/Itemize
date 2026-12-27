import { DocumentStatusSummary } from '../common/document-summary';
import { Args, Int, Mutation, Query, Resolver } from '@nestjs/graphql';
import { CsrfProtected, OrganizationScoped, RequiresPlan } from '../common/metadata';
import { PageInput } from '../common/pagination';
import { refuseReadOnlyMember } from '../common/read-only-member';
import { RequestContextService } from '../request-context/request-context.service';
import {
  CreateInvoiceInput,
  CreateInvoicePaymentLinkInput,
  InvoiceFilterInput,
  PreviewInvoiceEmailInput,
  SendInvoiceInput,
  UpdateInvoiceInput,
} from './invoice.inputs';
import {
  DeleteInvoiceResult,
  Invoice,
  InvoiceEmailPreview,
  InvoicePage,
} from './invoice.types';
import { InvoiceEmailPreviewService } from './invoice-email-preview.service';
import { InvoiceEmailDeliveryService } from './invoice-email-delivery.service';
import { InvoiceSendResult } from './invoice-email-delivery.types';
import { InvoicePaymentLinkService } from './invoice-payment-link.service';
import { InvoicePaymentLinkResult } from './invoice-payment-link.types';
import { InvoicesService } from './invoices.service';

@RequiresPlan()
@Resolver(() => Invoice)
export class InvoicesResolver {
  constructor(
    private readonly invoices: InvoicesService,
    private readonly emailPreview: InvoiceEmailPreviewService,
    private readonly emailDelivery: InvoiceEmailDeliveryService,
    private readonly paymentLinks: InvoicePaymentLinkService,
    private readonly requestContext: RequestContextService,
  ) {}

  @OrganizationScoped()
  @Query(() => [DocumentStatusSummary])
  invoiceStatusSummary(): Promise<DocumentStatusSummary[]> {
    return this.invoices.statusSummary(this.organizationId());
  }

  @OrganizationScoped()
  @Query(() => InvoicePage, { name: 'invoices' })
  invoicePage(
    @Args('filter', { nullable: true }) filter?: InvoiceFilterInput,
    @Args('page', { nullable: true }) page?: PageInput,
  ): Promise<InvoicePage> {
    return this.invoices.list(this.organizationId(), filter, page);
  }

  @OrganizationScoped()
  @Query(() => Invoice)
  invoice(
    @Args('id', { type: () => Int }) id: number,
  ): Promise<Invoice> {
    return this.invoices.get(this.organizationId(), id);
  }

  @OrganizationScoped()
  @Query(() => InvoiceSendResult, {nullable:true})
  invoiceDeliveryStatus(@Args('id',{type:()=>Int}) id:number): Promise<InvoiceSendResult | null> {
    return this.emailDelivery.status(this.organizationId(),id);
  }

  @CsrfProtected()
  @OrganizationScoped()
  @Mutation(() => InvoiceSendResult)
  retryInvoiceDelivery(@Args('deliveryId',{type:()=>Int}) id:number): Promise<InvoiceSendResult> {
    return this.emailDelivery.retry(this.organizationId(),id);
  }

  @CsrfProtected()
  @OrganizationScoped()
  @Mutation(() => Invoice)
  createInvoice(
    @Args('input') input: CreateInvoiceInput,
    @Args('idempotencyKey') idempotencyKey: string,
  ): Promise<Invoice> {
    return this.invoices.create(
      this.organizationId(),
      this.userId(),
      input,
      idempotencyKey,
    );
  }

  @CsrfProtected()
  @OrganizationScoped()
  @Mutation(() => Invoice)
  updateInvoice(
    @Args('id', { type: () => Int }) id: number,
    @Args('input') input: UpdateInvoiceInput,
  ): Promise<Invoice> {
    return this.invoices.update(this.organizationId(), id, input);
  }

  @CsrfProtected()
  @OrganizationScoped()
  @Mutation(() => DeleteInvoiceResult)
  deleteInvoice(
    @Args('id', { type: () => Int }) id: number,
  ): Promise<DeleteInvoiceResult> {
    refuseReadOnlyMember(this.requestContext);
    return this.invoices.delete(this.organizationId(), id);
  }

  /** Asks for nothing more. The record stays, with its number and its payments, and nothing is given back. */
  @CsrfProtected()
  @OrganizationScoped()
  @Mutation(() => Invoice)
  cancelInvoice(
    @Args('id', { type: () => Int }) id: number,
  ): Promise<Invoice> {
    refuseReadOnlyMember(this.requestContext);
    return this.invoices.cancel(this.organizationId(), this.userId(), id);
  }

  /** Takes a cancelling back. */
  @CsrfProtected()
  @OrganizationScoped()
  @Mutation(() => Invoice)
  reopenInvoice(
    @Args('id', { type: () => Int }) id: number,
  ): Promise<Invoice> {
    refuseReadOnlyMember(this.requestContext);
    return this.invoices.reopen(this.organizationId(), id);
  }

  @CsrfProtected()
  @OrganizationScoped()
  @Mutation(() => InvoiceEmailPreview)
  previewInvoiceEmail(
    @Args('input') input: PreviewInvoiceEmailInput,
  ): Promise<InvoiceEmailPreview> {
    return this.emailPreview.preview(this.organizationId(), input);
  }

  @CsrfProtected()
  @OrganizationScoped()
  @Mutation(() => InvoiceSendResult)
  sendInvoice(
    @Args('id', { type: () => Int }) id: number,
    @Args('input') input: SendInvoiceInput,
  ): Promise<InvoiceSendResult> {
    return this.emailDelivery.send(
      this.organizationId(), this.userId(), id, input,
    );
  }

  @CsrfProtected()
  @OrganizationScoped()
  @Mutation(() => InvoicePaymentLinkResult)
  createInvoicePaymentLink(
    @Args('id', { type: () => Int }) id: number,
    @Args('input') input: CreateInvoicePaymentLinkInput,
  ): Promise<InvoicePaymentLinkResult> {
    return this.paymentLinks.create(
      this.organizationId(), id, input.idempotencyKey,
    );
  }

  private organizationId(): number {
    const organization = this.requestContext.current().organization;
    if (!organization) {
      throw new Error('Verified organization context is unavailable');
    }
    return organization.organizationId;
  }

  private userId(): number {
    const identity = this.requestContext.current().identity;
    if (!identity) throw new Error('Verified identity context is unavailable');
    return identity.userId;
  }
}
