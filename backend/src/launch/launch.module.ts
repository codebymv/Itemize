import { Module } from '@nestjs/common';
import { AdminOperationsModule } from '../admin-operations/admin-operations.module';
import { LaunchAccess } from './launch-access.service';
import { LaunchAdminResolver } from './launch-admin.resolver';
import { LaunchEnrollmentService } from './launch-enrollment.service';
import { LaunchResolver } from './launch.resolver';

@Module({
  imports: [AdminOperationsModule],
  providers: [LaunchAccess, LaunchEnrollmentService, LaunchResolver, LaunchAdminResolver],
  exports: [LaunchAccess],
})
export class LaunchModule {}
