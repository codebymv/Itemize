import { AVATAR_CATALOG } from '../common/avatar-catalog';
import { AvatarOption } from './auth.types';
import { UpdateViewerAvatarInput } from './auth.inputs';
import { Args, Context, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Request, Response } from 'express';
import { AccountScoped, CsrfProtected, Public } from '../common/metadata';
import { RequestContextService } from '../request-context/request-context.service';
import {
  ChangePasswordInput,
  DeleteViewerAccountInput,
  GoogleAccessTokenInput,
  LoginInput,
  RegisterInput,
  RecoverViewerAccountInput,
  SignupMode,
  RequestPasswordResetInput,
  ResetPasswordInput,
  ResendVerificationInput,
  UpdateViewerPreferencesInput,
  UpdateViewerProfileInput,
  VerifyEmailInput,
} from './auth.inputs';
import { AuthRateLimitService } from './auth-rate-limit.service';
import { IdentityLifecycleService } from './identity-lifecycle.service';
import { SessionService } from './session.service';
import {
  AuthMessagePayload,
  AuthSessionPayload,
  AuthSessionStatus,
  CsrfTokenPayload,
  CurrentUser,
} from './auth.types';
import { AccountDataExportService } from './account-data-export.service';
import { AccountDataExport } from './account-data-export.types';
import { AccountDeletionService } from './account-deletion.service';
import {
  AccountDeletionPreflightPayload,
  AccountDeletionScheduledPayload,
} from './account-deletion.types';

type GraphqlHttpContext = { req: Request; res: Response };

@AccountScoped()
@Resolver()
export class AuthResolver {
  constructor(
    private readonly sessions: SessionService,
    private readonly identityLifecycle: IdentityLifecycleService,
    private readonly rateLimit: AuthRateLimitService,
    private readonly requestContext: RequestContextService,
    private readonly accountDataExports: AccountDataExportService,
    private readonly accountDeletions: AccountDeletionService,
  ) {}

  @Public()
  @Mutation(() => AuthMessagePayload)
  async register(
    @Args('input') input: RegisterInput,
    @Context() context: GraphqlHttpContext,
  ) {
    await this.rateLimit.consume(context.req, input.email);
    return this.identityLifecycle.register(
      input.email,
      input.password,
      input.name,
      input.signupMode ?? SignupMode.FREE,
      input.invitationToken,
      input.timezone,
    );
  }

  @Public()
  @Mutation(() => AuthSessionPayload)
  async verifyEmail(
    @Args('input') input: VerifyEmailInput,
    @Context() context: GraphqlHttpContext,
  ) {
    await this.rateLimit.consume(context.req);
    return this.identityLifecycle.verifyEmail(input.token, context.res);
  }

  @Public()
  @Mutation(() => AuthMessagePayload)
  async resendVerificationEmail(
    @Args('input') input: ResendVerificationInput,
    @Context() context: GraphqlHttpContext,
  ) {
    await this.rateLimit.consumeStrict(context.req, input.email);
    return this.identityLifecycle.resendVerification(
      input.email,
      input.invitationToken,
    );
  }

  @Public()
  @Mutation(() => AuthMessagePayload)
  async requestPasswordReset(
    @Args('input') input: RequestPasswordResetInput,
    @Context() context: GraphqlHttpContext,
  ) {
    await this.rateLimit.consumeStrict(context.req, input.email);
    return this.identityLifecycle.requestPasswordReset(input.email);
  }

  @Public()
  @Mutation(() => AuthMessagePayload)
  resetPassword(
    @Args('input') input: ResetPasswordInput,
    @Context() context: GraphqlHttpContext,
  ) {
    this.rateLimit.consume(context.req);
    return this.identityLifecycle.resetPassword(input.token, input.password);
  }

  @Query(() => AccountDeletionPreflightPayload)
  viewerAccountDeletionPreflight(): Promise<AccountDeletionPreflightPayload> {
    const identity = this.requestContext.current().identity;
    if (!identity) throw new Error('Verified user identity is unavailable');
    return this.accountDeletions.preflight(identity.userId);
  }

  @CsrfProtected()
  @Mutation(() => AuthMessagePayload)
  changePassword(@Args('input') input: ChangePasswordInput) {
    const identity = this.requestContext.current().identity;
    if (!identity) throw new Error('Verified user identity is unavailable');
    return this.identityLifecycle.changePassword(
      identity.userId,
      input.currentPassword,
      input.newPassword,
    );
  }

  @CsrfProtected()
  @Mutation(() => CurrentUser)
  updateViewerProfile(@Args('input') input: UpdateViewerProfileInput) {
    const identity = this.requestContext.current().identity;
    if (!identity) throw new Error('Verified user identity is unavailable');
    return this.identityLifecycle.updateViewerProfile(identity.userId, input.name);
  }

  @Query(() => [AvatarOption])
  avatarCatalog() {
    return AVATAR_CATALOG;
  }

  @CsrfProtected()
  @Mutation(() => CurrentUser)
  updateViewerAvatar(@Args('input') input: UpdateViewerAvatarInput) {
    const identity = this.requestContext.current().identity;
    if (!identity) throw new Error('Verified user identity is unavailable');
    return this.identityLifecycle.updateViewerAvatar(identity.userId, input.avatarKey);
  }

  @CsrfProtected()
  @Mutation(() => CurrentUser)
  updateViewerPreferences(@Args('input') input: UpdateViewerPreferencesInput) {
    const identity = this.requestContext.current().identity;
    if (!identity) throw new Error('Verified user identity is unavailable');
    return this.identityLifecycle.updateViewerPreferences(identity.userId, input.themeColor);
  }

  @Public()
  @Mutation(() => AuthSessionPayload)
  login(@Args('input') input: LoginInput, @Context() context: GraphqlHttpContext) {
    this.rateLimit.consume(context.req, input.email);
    return this.sessions.login(input.email, input.password, context.res);
  }

  @Public()
  @Mutation(() => AuthSessionPayload)
  loginWithGoogleAccessToken(
    @Args('input') input: GoogleAccessTokenInput,
    @Context() context: GraphqlHttpContext,
  ) {
    this.rateLimit.consume(context.req);
    return this.sessions.googleLogin(
      input.accessToken,
      context.res,
      input.signupMode ?? SignupMode.FREE,
      input.timezone,
    );
  }

  @Query(() => CurrentUser)
  currentUser(): Promise<CurrentUser> {
    const identity = this.requestContext.current().identity;
    if (!identity) throw new Error('Verified user identity is unavailable');
    return this.sessions.currentUser(identity.userId);
  }

  @Query(() => AccountDataExport)
  viewerDataExport(): Promise<AccountDataExport> {
    const identity = this.requestContext.current().identity;
    if (!identity) throw new Error('Verified user identity is unavailable');
    return this.accountDataExports.exportForUser(identity.userId);
  }

  @CsrfProtected()
  @Mutation(() => AccountDeletionScheduledPayload)
  deleteViewerAccount(
    @Args('input') input: DeleteViewerAccountInput,
    @Context() context: GraphqlHttpContext,
  ): Promise<AccountDeletionScheduledPayload> {
    const identity = this.requestContext.current().identity;
    if (!identity) throw new Error('Verified user identity is unavailable');
    return this.accountDeletions.deleteViewer(
      identity.userId,
      input.confirmation,
      input.currentPassword,
      context.res,
    );
  }

  @Public()
  @CsrfProtected()
  @Mutation(() => AuthMessagePayload)
  recoverViewerAccount(
    @Args('input') input: RecoverViewerAccountInput,
  ): Promise<AuthMessagePayload> {
    return this.accountDeletions.recover(input.token);
  }

  @Public()
  @Query(() => CsrfTokenPayload)
  csrfToken(@Context() context: GraphqlHttpContext): CsrfTokenPayload {
    return {
      token: this.sessions.csrfToken(
        context.req.cookies?.['csrf-token'],
        context.res,
      ),
    };
  }

  @Public()
  @CsrfProtected()
  @Mutation(() => AuthSessionStatus)
  refreshSession(@Context() context: GraphqlHttpContext) {
    return this.sessions.refresh(context.req.cookies?.itemize_refresh, context.res);
  }

  @Public()
  @CsrfProtected()
  @Mutation(() => AuthSessionStatus)
  logout(@Context() context: GraphqlHttpContext): Promise<AuthSessionStatus> {
    return this.sessions.logout(context.res, context.req.cookies?.itemize_refresh, context.req.cookies?.itemize_auth);
  }
}
