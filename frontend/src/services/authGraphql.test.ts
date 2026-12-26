import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  graphqlMutationRequest,
  graphqlPublicRequest,
  graphqlRequest,
} from '@/services/graphqlClient';
import {
  getCurrentUserViaGraphql,
  getViewerDataExportViaGraphql,
  getViewerAccountDeletionPreflightViaGraphql,
  recoverViewerAccountViaGraphql,
  deleteViewerAccountViaGraphql,
  changePasswordViaGraphql,
  loginViaGraphql,
  loginWithGoogleAccessTokenViaGraphql,
  logoutViaGraphql,
  registerViaGraphql,
  requestPasswordResetViaGraphql,
  resetPasswordViaGraphql,
  resendVerificationViaGraphql,
  updateViewerProfileViaGraphql,
  verifyEmailViaGraphql,
} from './authGraphql';

const device = vi.hoisted(() => ({ zone: undefined as string | undefined }));
vi.mock('@/lib/deviceTimeZone', () => ({ deviceTimeZone: () => device.zone }));
vi.mock('@/services/graphqlClient', () => ({
  graphqlMutationRequest: vi.fn(),
  graphqlPublicRequest: vi.fn(),
  graphqlRequest: vi.fn(),
}));

describe('authentication GraphQL adapter', () => {
  beforeEach(() => { vi.clearAllMocks(); device.zone = undefined; });
  afterEach(() => vi.unstubAllEnvs());

  it('maps login, current-user, and logout operations', async () => {
    vi.mocked(graphqlPublicRequest).mockResolvedValue({
      login: { success: true, user: { uid: 7 } },
    });
    await expect(loginViaGraphql('member@example.com', 'password')).resolves.toMatchObject({
      success: true,
      user: { uid: 7 },
    });
    expect(graphqlPublicRequest).toHaveBeenCalledWith(
      expect.stringContaining('mutation Login'),
      { input: { email: 'member@example.com', password: 'password' } },
    );

    vi.mocked(graphqlRequest).mockResolvedValue({ currentUser: { id: 7 } });
    await expect(getCurrentUserViaGraphql()).resolves.toMatchObject({ id: 7 });

    vi.mocked(graphqlMutationRequest).mockResolvedValue({ logout: { success: true } });
    await expect(logoutViaGraphql()).resolves.toBeUndefined();
    expect(graphqlMutationRequest).toHaveBeenCalledWith(
      expect.stringContaining('mutation Logout'),
      {},
    );
  });

  it('maps the authenticated account data export', async () => {
    vi.mocked(graphqlRequest).mockResolvedValue({
      viewerDataExport: {
        schemaVersion: 1,
        generatedAt: '2026-08-27T12:00:00.000Z',
        filename: 'itemize-account-export-2026-08-27.json',
        data: { account: { email: 'member@example.com' } },
      },
    });

    await expect(getViewerDataExportViaGraphql()).resolves.toMatchObject({
      schemaVersion: 1,
      filename: 'itemize-account-export-2026-08-27.json',
    });
    expect(graphqlRequest).toHaveBeenCalledWith(
      expect.stringContaining('query ViewerDataExport'),
      {},
    );
  });

  it('maps protected account deletion confirmation', async () => {
    vi.mocked(graphqlMutationRequest).mockResolvedValue({
      deleteViewerAccount: { success: true, message: 'Deleted' },
    });

    await expect(
      deleteViewerAccountViaGraphql('member@example.com', 'StrongPass1'),
    ).resolves.toMatchObject({ success: true });
    expect(graphqlMutationRequest).toHaveBeenCalledWith(
      expect.stringContaining('mutation DeleteViewerAccount'),
      {
        input: {
          confirmation: 'member@example.com',
          currentPassword: 'StrongPass1',
        },
      },
    );
  });

  it('maps deletion preflight and public recovery', async () => {
    vi.mocked(graphqlRequest).mockResolvedValue({
      viewerAccountDeletionPreflight: {
        eligible: true,
        recoveryDays: 7,
        blockers: [],
      },
    });
    await expect(getViewerAccountDeletionPreflightViaGraphql()).resolves.toMatchObject({
      eligible: true,
      recoveryDays: 7,
    });
    expect(graphqlRequest).toHaveBeenCalledWith(
      expect.stringContaining('query ViewerAccountDeletionPreflight'),
      {},
    );

    vi.mocked(graphqlMutationRequest).mockResolvedValue({
      recoverViewerAccount: { success: true, email: 'member@example.com' },
    });
    await expect(recoverViewerAccountViaGraphql('recovery-token')).resolves.toMatchObject({
      success: true,
    });
    expect(graphqlMutationRequest).toHaveBeenCalledWith(
      expect.stringContaining('mutation RecoverViewerAccount'),
      { input: { token: 'recovery-token' } },
    );
  });

  it('maps registration, verification, and resend operations', async () => {
    vi.mocked(graphqlPublicRequest)
      .mockResolvedValueOnce({ register: { success: true, email: 'new@example.com' } })
      .mockResolvedValueOnce({ verifyEmail: { success: true, user: { uid: 8 } } })
      .mockResolvedValueOnce({ resendVerificationEmail: { success: true } });

    await registerViaGraphql('new@example.com', 'StrongPass1', 'New Member');
    expect(graphqlPublicRequest).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining('mutation Register'),
      { input: { email: 'new@example.com', password: 'StrongPass1', name: 'New Member', signupMode: 'FREE' } },
    );
    await expect(verifyEmailViaGraphql('token')).resolves.toMatchObject({ success: true });
    expect(graphqlPublicRequest).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('mutation VerifyEmail'),
      { input: { token: 'token' } },
    );
    await resendVerificationViaGraphql('new@example.com');
    expect(graphqlPublicRequest).toHaveBeenNthCalledWith(
      3,
      expect.stringContaining('mutation ResendVerificationEmail'),
      { input: { email: 'new@example.com' } },
    );
  });

  it('tells the server the time zone of the device when an account may be made', async () => {
    device.zone = 'America/Phoenix';
    vi.mocked(graphqlPublicRequest)
      .mockResolvedValueOnce({ register: { success: true } })
      .mockResolvedValueOnce({ loginWithGoogleAccessToken: { success: true, user: { uid: 8 } } });

    await registerViaGraphql('new@example.com', 'StrongPass1');
    expect(graphqlPublicRequest).toHaveBeenLastCalledWith(expect.stringContaining('mutation Register'),
      { input: { email: 'new@example.com', password: 'StrongPass1', signupMode: 'FREE', timezone: 'America/Phoenix' } });
    await loginWithGoogleAccessTokenViaGraphql('google-token', 'TRIAL');
    expect(graphqlPublicRequest).toHaveBeenLastCalledWith(expect.stringContaining('mutation LoginWithGoogle'),
      { input: { accessToken: 'google-token', signupMode: 'TRIAL', timezone: 'America/Phoenix' } });
  });

  it('signs up all the same when the device names no time zone', async () => {
    vi.mocked(graphqlPublicRequest).mockResolvedValue({ loginWithGoogleAccessToken: { success: true, user: { uid: 8 } } });
    await loginWithGoogleAccessTokenViaGraphql('google-token');
    expect(graphqlPublicRequest).toHaveBeenLastCalledWith(expect.any(String), { input: { accessToken: 'google-token', signupMode: 'FREE' } });
  });

  it('maps recovery plus protected password and profile mutations', async () => {
    vi.mocked(graphqlPublicRequest)
      .mockResolvedValueOnce({ requestPasswordReset: { success: true } })
      .mockResolvedValueOnce({ resetPassword: { success: true } });
    vi.mocked(graphqlMutationRequest)
      .mockResolvedValueOnce({ changePassword: { success: true } })
      .mockResolvedValueOnce({ updateViewerProfile: { id: 7, name: 'Updated' } });

    await requestPasswordResetViaGraphql('member@example.com');
    expect(graphqlPublicRequest).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining('mutation RequestPasswordReset'),
      { input: { email: 'member@example.com' } },
    );
    await resetPasswordViaGraphql('reset-token', 'StrongPass2');
    expect(graphqlPublicRequest).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('mutation ResetPassword'),
      { input: { token: 'reset-token', password: 'StrongPass2' } },
    );
    await changePasswordViaGraphql('StrongPass1', 'StrongPass2');
    expect(graphqlMutationRequest).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining('mutation ChangePassword'),
      { input: { currentPassword: 'StrongPass1', newPassword: 'StrongPass2' } },
    );
    await updateViewerProfileViaGraphql('Updated');
    expect(graphqlMutationRequest).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('mutation UpdateViewerProfile'),
      { input: { name: 'Updated' } },
    );
  });
});
