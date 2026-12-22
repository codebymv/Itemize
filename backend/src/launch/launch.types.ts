import { Field, GraphQLISODateTime, InputType, Int, ObjectType } from '@nestjs/graphql';

@ObjectType()
export class LaunchEnrollment {
  @Field() capability: string;
  @Field() enabled: boolean;
  /** False once the expiry has passed, whatever `enabled` says. */
  @Field() active: boolean;
  @Field(() => GraphQLISODateTime, { nullable: true }) expiresAt: Date | null;
  @Field() reason: string;
  @Field(() => GraphQLISODateTime) updatedAt: Date;
}

@ObjectType()
export class LaunchOrganization {
  @Field(() => Int) organizationId: number;
  @Field() name: string;
  @Field(() => String, { nullable: true }) ownerEmail: string | null;
  /** Predates the policy and keeps what it could do. */
  @Field() grandfathered: boolean;
  @Field() plan: string;
  @Field() subscriptionStatus: string;
  /** Recent provider confirmation of a card attached to the paying customer. */
  @Field() cardOnFile: boolean;
  @Field(() => [LaunchEnrollment]) enrollments: LaunchEnrollment[];
}

@ObjectType()
export class LaunchPilot {
  @Field() capability: string;
  /** Named for enrollment in this environment, with the operator available. */
  @Field() open: boolean;
  /** Its provider is configured and the worker that owns its queue is running. */
  @Field() ready: boolean;
  /** Any workspace can open it by buying a plan, with no enrollment. */
  @Field() selfServe: boolean;
  /** Needs a card on file as well. */
  @Field() needsCard: boolean;
}

/** What this environment is configured to offer. Names and switches, never a secret. */
@ObjectType()
export class LaunchEnvironment {
  @Field() canApprove: boolean;
  @Field() signupMode: string;
  /** Every organization is treated as it was before the policy, so enrollment changes nothing. */
  @Field() preserving: boolean;
  @Field(() => [String]) defaultSet: string[];
  @Field(() => [String]) disabled: string[];
  @Field() operatorAvailable: boolean;
  @Field() visitorAssistant: boolean;
  @Field(() => [LaunchPilot]) pilots: LaunchPilot[];
}

@InputType()
export class SetLaunchEnrollmentInput {
  @Field(() => Int) organizationId: number;
  @Field() capability: string;
  @Field() enabled: boolean;
  @Field(() => GraphQLISODateTime, { nullable: true }) expiresAt?: Date | null;
  @Field() reason: string;
}
