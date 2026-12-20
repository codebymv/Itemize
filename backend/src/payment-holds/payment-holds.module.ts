import { Module } from '@nestjs/common';
import { AdminOperationsModule } from '../admin-operations/admin-operations.module';
import { PaymentHoldsAdminResolver } from './payment-holds-admin.resolver';
import { PaymentHoldsService } from './payment-holds.service';

@Module({
  imports: [AdminOperationsModule],
  providers: [PaymentHoldsService, PaymentHoldsAdminResolver],
})
export class PaymentHoldsModule {}
