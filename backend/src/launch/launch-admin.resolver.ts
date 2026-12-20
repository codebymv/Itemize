import { UseGuards } from '@nestjs/common';
import { Args, Int, Mutation, Query, Resolver } from '@nestjs/graphql';
import { AdminAccessGuard } from '../admin-operations/admin-access.guard';
import { CsrfProtected, PlatformAdminScoped } from '../common/metadata';
import { RequestContextService } from '../request-context/request-context.service';
import { LaunchEnrollmentService } from './launch-enrollment.service';
import { LaunchEnvironment, LaunchOrganization, SetLaunchEnrollmentInput } from './launch.types';
import { canApprove, describeEnvironment } from './policy';

/** Platform administrators only. A workspace owner cannot enroll their own organization. */
@UseGuards(AdminAccessGuard)
@PlatformAdminScoped()
@Resolver()
export class LaunchAdminResolver {
  constructor(private readonly enrollments: LaunchEnrollmentService, private readonly context: RequestContextService) {}

  /** What this environment offers, so the operator can see what an enrollment would do here. */
  @Query(() => LaunchEnvironment)
  adminLaunchEnvironment(): LaunchEnvironment {
    return { ...describeEnvironment(), canApprove: canApprove(this.context.current().identity?.userId) };
  }

  @Query(() => LaunchOrganization)
  adminLaunchOrganization(@Args('organizationId', { type: () => Int }) organizationId: number): Promise<LaunchOrganization> {
    return this.enrollments.organization(organizationId);
  }

  @Query(() => [LaunchOrganization])
  adminLaunchOrganizations(@Args('search') search: string): Promise<LaunchOrganization[]> {
    return this.enrollments.search(search);
  }

  @CsrfProtected()
  @Mutation(() => LaunchOrganization)
  setAdminLaunchEnrollment(@Args('input') input: SetLaunchEnrollmentInput): Promise<LaunchOrganization> {
    const identity = this.context.current().identity;
    if (!identity) throw new Error('Verified identity unavailable');
    return this.enrollments.set(identity.userId, input);
  }
}
