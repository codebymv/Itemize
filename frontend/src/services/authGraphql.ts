import {
  graphqlMutationRequest,
  graphqlPublicRequest,
  graphqlRequest,
} from '@/services/graphqlClient';
import { deviceTimeZone } from '@/lib/deviceTimeZone';
import type { ThemeColor } from '@/lib/themeColor';

export type AuthGraphqlUser = {
  uid: number;
  email: string;
  name: string;
  role: 'USER' | 'ADMIN';
  provider: string;
  photoURL: string;
  avatarKey?: string | null;
};

export type CurrentGraphqlUser = {
  id: number;
  email: string;
  name: string;
  provider: string;
  emailVerified: boolean;
  role: 'USER' | 'ADMIN';
  createdAt: string;
  themeColor: string;
  avatarKey?: string | null;
};

export type SignupMode = 'FREE' | 'TRIAL';

export type ViewerDataExport = {
  schemaVersion: number;
  generatedAt: string;
  filename: string;
  data: Record<string, unknown>;
};

export type AccountDeletionPreflight = {
  eligible: boolean;
  recoveryDays: number;
  membershipCount: number;
  ownedOrganizationCount: number;
  blockers: Array<{
    reason: 'OWNERSHIP_TRANSFER_REQUIRED' | 'ACTIVE_SUBSCRIPTION' | 'SIGNATURE_EVIDENCE_RETAINED';
    organizationId: number;
    organizationName: string;
  }>;
  retentionNotices: string[];
  scheduledAt?: string;
};

const SESSION_FIELDS = `
  success
  user { uid email name role provider photoURL avatarKey }
`;

export const loginViaGraphql = async (email: string, password: string) => {
  const data = await graphqlPublicRequest<
    { login: { success: boolean; user: AuthGraphqlUser } },
    { input: { email: string; password: string } }
  >(
    `mutation Login($input: LoginInput!) {
      login(input: $input) { ${SESSION_FIELDS} }
    }`,
    { input: { email, password } },
  );
  return data.login;
};

export const registerViaGraphql = async (
  email: string,
  password: string,
  name?: string,
  signupMode: SignupMode = 'FREE',
  invitationToken?: string,
) => {
  const timezone = deviceTimeZone();
  const data = await graphqlPublicRequest<
    { register: { success: boolean; message: string; email?: string } },
    { input: { email: string; password: string; name?: string; signupMode: SignupMode; invitationToken?: string; timezone?: string } }
  >(
    `mutation Register($input: RegisterInput!) {
      register(input: $input) { success message email }
    }`,
    {
      input: {
        email,
        password,
        ...(name ? { name } : {}),
        signupMode,
        ...(invitationToken ? { invitationToken } : {}),
        ...(timezone ? { timezone } : {}),
      },
    },
  );
  return data.register;
};

export const verifyEmailViaGraphql = async (token: string) => {
  const data = await graphqlPublicRequest<
    { verifyEmail: { success: boolean; user: AuthGraphqlUser } },
    { input: { token: string } }
  >(
    `mutation VerifyEmail($input: VerifyEmailInput!) {
      verifyEmail(input: $input) { ${SESSION_FIELDS} }
    }`,
    { input: { token } },
  );
  return data.verifyEmail;
};

export const resendVerificationViaGraphql = async (email: string, invitationToken?: string) => {
  const data = await graphqlPublicRequest<
    { resendVerificationEmail: { success: boolean; message: string } },
    { input: { email: string; invitationToken?: string } }
  >(
    `mutation ResendVerificationEmail($input: ResendVerificationInput!) {
      resendVerificationEmail(input: $input) { success message }
    }`,
    { input: { email, ...(invitationToken ? { invitationToken } : {}) } },
  );
  return data.resendVerificationEmail;
};

export const requestPasswordResetViaGraphql = async (email: string) => {
  const data = await graphqlPublicRequest<
    { requestPasswordReset: { success: boolean; message: string } },
    { input: { email: string } }
  >(
    `mutation RequestPasswordReset($input: RequestPasswordResetInput!) {
      requestPasswordReset(input: $input) { success message }
    }`,
    { input: { email } },
  );
  return data.requestPasswordReset;
};

export const resetPasswordViaGraphql = async (token: string, password: string) => {
  const data = await graphqlPublicRequest<
    { resetPassword: { success: boolean; message: string } },
    { input: { token: string; password: string } }
  >(
    `mutation ResetPassword($input: ResetPasswordInput!) {
      resetPassword(input: $input) { success message }
    }`,
    { input: { token, password } },
  );
  return data.resetPassword;
};

export const changePasswordViaGraphql = async (
  currentPassword: string,
  newPassword: string,
) => {
  const data = await graphqlMutationRequest<
    { changePassword: { success: boolean; message: string } },
    { input: { currentPassword: string; newPassword: string } }
  >(
    `mutation ChangePassword($input: ChangePasswordInput!) {
      changePassword(input: $input) { success message }
    }`,
    { input: { currentPassword, newPassword } },
  );
  return data.changePassword;
};

export const updateViewerProfileViaGraphql = async (name: string) => {
  const data = await graphqlMutationRequest<
    { updateViewerProfile: CurrentGraphqlUser },
    { input: { name: string } }
  >(
    `mutation UpdateViewerProfile($input: UpdateViewerProfileInput!) {
      updateViewerProfile(input: $input) {
        id email name provider emailVerified role createdAt themeColor avatarKey
      }
    }`,
    { input: { name } },
  );
  return data.updateViewerProfile;
};

/** Theme colour is the only viewer preference stored server-side so far. */
export const updateViewerPreferencesViaGraphql = async (themeColor: ThemeColor) => {
  const data = await graphqlMutationRequest<
    { updateViewerPreferences: CurrentGraphqlUser },
    { input: { themeColor: ThemeColor } }
  >(
    `mutation UpdateViewerPreferences($input: UpdateViewerPreferencesInput!) {
      updateViewerPreferences(input: $input) {
        id email name provider emailVerified role createdAt themeColor avatarKey
      }
    }`,
    { input: { themeColor } },
  );
  return data.updateViewerPreferences;
};

export const loginWithGoogleAccessTokenViaGraphql = async (
  accessToken: string,
  signupMode: SignupMode = 'FREE',
) => {
  // A first sign-in makes the account. For one that exists the server leaves its time zone alone.
  const timezone = deviceTimeZone();
  const data = await graphqlPublicRequest<
    { loginWithGoogleAccessToken: { success: boolean; user: AuthGraphqlUser } },
    { input: { accessToken: string; signupMode: SignupMode; timezone?: string } }
  >(
    `mutation LoginWithGoogle($input: GoogleAccessTokenInput!) {
      loginWithGoogleAccessToken(input: $input) { ${SESSION_FIELDS} }
    }`,
    { input: { accessToken, signupMode, ...(timezone ? { timezone } : {}) } },
  );
  return data.loginWithGoogleAccessToken;
};

export const getCurrentUserViaGraphql = async (): Promise<CurrentGraphqlUser> => {
  const data = await graphqlRequest<
    { currentUser: CurrentGraphqlUser },
    Record<string, never>
  >(
    `query CurrentUser {
      currentUser { id email name provider emailVerified role createdAt themeColor avatarKey }
    }`,
    {},
  );
  return data.currentUser;
};

export const getViewerDataExportViaGraphql = async (): Promise<ViewerDataExport> => {
  const data = await graphqlRequest<
    { viewerDataExport: ViewerDataExport },
    Record<string, never>
  >(
    `query ViewerDataExport {
      viewerDataExport { schemaVersion generatedAt filename data }
    }`,
    {},
  );
  return data.viewerDataExport;
};

export const getViewerAccountDeletionPreflightViaGraphql = async () => {
  const data = await graphqlRequest<
    { viewerAccountDeletionPreflight: AccountDeletionPreflight },
    Record<string, never>
  >(
    `query ViewerAccountDeletionPreflight {
      viewerAccountDeletionPreflight {
        eligible recoveryDays membershipCount ownedOrganizationCount scheduledAt
        blockers { reason organizationId organizationName }
        retentionNotices
      }
    }`,
    {},
  );
  return data.viewerAccountDeletionPreflight;
};

export const deleteViewerAccountViaGraphql = async (
  confirmation: string,
  currentPassword?: string,
) => {
  const data = await graphqlMutationRequest<
    { deleteViewerAccount: {
      success: boolean;
      message: string;
      email: string;
      scheduledAt: string;
      recoveryDays: number;
    } },
    { input: { confirmation: string; currentPassword?: string } }
  >(
    `mutation DeleteViewerAccount($input: DeleteViewerAccountInput!) {
      deleteViewerAccount(input: $input) {
        success message email scheduledAt recoveryDays
      }
    }`,
    {
      input: {
        confirmation,
        ...(currentPassword ? { currentPassword } : {}),
      },
    },
  );
  return data.deleteViewerAccount;
};

export const recoverViewerAccountViaGraphql = async (token: string) => {
  const data = await graphqlMutationRequest<
    { recoverViewerAccount: { success: boolean; message: string; email?: string } },
    { input: { token: string } }
  >(
    `mutation RecoverViewerAccount($input: RecoverViewerAccountInput!) {
      recoverViewerAccount(input: $input) { success message email }
    }`,
    { input: { token } },
  );
  return data.recoverViewerAccount;
};

export const logoutViaGraphql = async (): Promise<void> => {
  await graphqlMutationRequest<
    { logout: { success: boolean } },
    Record<string, never>
  >(
    `mutation Logout { logout { success } }`,
    {},
  );
};

export type AvatarOption = { key: string; name: string };

export const getAvatarCatalogViaGraphql = async (): Promise<AvatarOption[]> => {
  const data = await graphqlRequest<{ avatarCatalog: AvatarOption[] }, Record<string, never>>(
    `query AvatarCatalog { avatarCatalog { key name } }`,
    {},
  );
  return data.avatarCatalog;
};

export const updateViewerAvatarViaGraphql = async (avatarKey: string | null) => {
  const data = await graphqlMutationRequest<
    { updateViewerAvatar: CurrentGraphqlUser },
    { input: { avatarKey: string | null } }
  >(`mutation UpdateViewerAvatar($input: UpdateViewerAvatarInput!) {
    updateViewerAvatar(input: $input) { id email name provider emailVerified role createdAt themeColor avatarKey }
  }`, { input: { avatarKey } });
  return data.updateViewerAvatar;
};
