import { Module } from '@nestjs/common';
import { ActivationModule } from '../activation/activation.module';
import { AuthModule } from '../auth/auth.module';
import { BillingModule } from '../billing/billing.module';
import { InvoicesModule } from '../invoices/invoices.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { EstimatePdfController } from './estimate-pdf.controller';
import { EstimatePdfService } from './estimate-pdf.service';
import { EstimatesRepository } from './estimates.repository';
import { EstimatesResolver } from './estimates.resolver';
import { EstimatesService } from './estimates.service';
import { EstimateEmailDeliveryService } from './estimate-email-delivery.service';
import { EstimateEmailDeliverySchedulerService } from './estimate-email-delivery-scheduler.service';
import {
  ESTIMATE_EMAIL_PROVIDER,
  ResendEstimateEmailProvider,
} from './estimate-email.provider';
import { EstimatePublicController } from './estimate-public.controller';
import { EstimatePublicRepository } from './estimate-public.repository';
import { EstimatePublicService } from './estimate-public.service';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [
    ActivationModule, AuthModule, BillingModule, InvoicesModule, NotificationsModule,
    OrganizationsModule,
  ],
  controllers: [EstimatePdfController, EstimatePublicController],
  providers: [
    EstimatePdfService,
    EstimatesRepository,
    EstimatePublicRepository,
    EstimatesService,
    EstimatePublicService,
    EstimateEmailDeliveryService,
    EstimateEmailDeliverySchedulerService,
    EstimatesResolver,
    ResendEstimateEmailProvider,
    {
      provide: ESTIMATE_EMAIL_PROVIDER,
      useExisting: ResendEstimateEmailProvider,
    },
  ],
  exports: [EstimatesService, EstimateEmailDeliveryService],
})
export class EstimatesModule {}
