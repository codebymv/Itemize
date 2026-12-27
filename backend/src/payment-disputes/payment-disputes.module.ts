import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { PaymentDisputeEmailService } from './payment-dispute-email.service';
import { PaymentDisputesRepository } from './payment-disputes.repository';

@Module({
  imports: [NotificationsModule],
  providers: [PaymentDisputesRepository, PaymentDisputeEmailService],
  exports: [PaymentDisputesRepository, PaymentDisputeEmailService],
})
export class PaymentDisputesModule {}
