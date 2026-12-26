import { Module } from '@nestjs/common';
import { InvoicesRepository } from './invoices.repository';
import { InvoiceEmailPreviewService } from './invoice-email-preview.service';
import { InvoicesResolver } from './invoices.resolver';
import { InvoicesService } from './invoices.service';
import { InvoiceEmailDeliveryService } from './invoice-email-delivery.service';
import { InvoicePaymentLinkService } from './invoice-payment-link.service';
import { AuthModule } from '../auth/auth.module';
import { ActivationModule } from '../activation/activation.module';
import { BillingModule } from '../billing/billing.module';
import { GetStartedModule } from '../get-started/get-started.module';
import { InvoiceLogoCleanupModule } from '../invoice-logo-cleanup/invoice-logo-cleanup.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { InvoicePdfController } from './invoice-pdf.controller';
import { InvoicePdfGuard } from './invoice-pdf.guard';
import { InvoicePdfService } from './invoice-pdf.service';
import {
  INVOICE_EMAIL_PROVIDER,
  INVOICE_PAYMENT_LINK_PROVIDER,
  INVOICE_PDF_RENDERER,
  ResendInvoiceEmailProvider,
  StripeInvoicePaymentLinkProvider,
} from './invoice-delivery.providers';
import { PdfLibInvoiceRenderer } from './invoice-pdf.renderer';
import { InvoicePdfBrandAssets } from './invoice-pdf-brand-assets';
import { InvoiceCheckoutService } from './invoice-checkout.service';
import { InvoicePaymentPageController } from './invoice-payment-page.controller';
import { InvoicePaymentPageRepository } from './invoice-payment-page.repository';
import { InvoicePaymentPageService } from './invoice-payment-page.service';
import { InvoicePaymentResultController } from './invoice-payment-result.controller';
import { InvoicePaymentResultRepository } from './invoice-payment-result.repository';
import { InvoicePaymentResultService } from './invoice-payment-result.service';

@Module({
  imports: [ActivationModule, AuthModule, BillingModule, GetStartedModule, InvoiceLogoCleanupModule, NotificationsModule, OrganizationsModule],
  controllers: [InvoicePdfController, InvoicePaymentPageController, InvoicePaymentResultController],
  providers: [
    InvoicesRepository,
    InvoicesService,
    InvoiceEmailPreviewService,
    InvoiceEmailDeliveryService,
    InvoicePaymentLinkService,
    InvoicePaymentPageRepository,
    InvoicePaymentPageService,
    InvoiceCheckoutService,
    InvoicePaymentResultRepository,
    InvoicePaymentResultService,
    InvoicePdfGuard,
    InvoicePdfService,
    ResendInvoiceEmailProvider,
    StripeInvoicePaymentLinkProvider,
    InvoicePdfBrandAssets,
    PdfLibInvoiceRenderer,
    { provide: INVOICE_EMAIL_PROVIDER, useExisting: ResendInvoiceEmailProvider },
    { provide: INVOICE_PAYMENT_LINK_PROVIDER, useExisting: StripeInvoicePaymentLinkProvider },
    { provide: INVOICE_PDF_RENDERER, useExisting: PdfLibInvoiceRenderer },
    InvoicesResolver,
  ],
  exports: [
    InvoicesService, InvoiceEmailDeliveryService, InvoiceCheckoutService, InvoicePaymentLinkService, InvoicePdfService,
  ],
})
export class InvoicesModule {}
