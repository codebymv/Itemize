import type { ReactNode } from 'react';
import { renderHook } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useGoogleSignIn } from './useGoogleSignIn';
import { GraphqlRequestError } from '@/services/graphqlClient';

type GoogleOptions = { onSuccess: (response: { access_token: string }) => Promise<void> };

const mocks = vi.hoisted(() => ({
  options: null as GoogleOptions | null,
  toast: vi.fn(),
  establishSession: vi.fn(),
  loginWithGoogle: vi.fn(),
}));

vi.mock('@react-oauth/google', () => ({
  useGoogleLogin: (options: GoogleOptions) => {
    mocks.options = options;
    return vi.fn();
  },
}));

vi.mock('@/components/ui/use-toast', () => ({ toast: mocks.toast }));

vi.mock('@/contexts/AuthContext', () => ({
  useAuthActions: () => ({ establishSession: mocks.establishSession }),
}));

vi.mock('@/lib/logger', () => ({
  default: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

vi.mock('@/services/authGraphql', () => ({
  loginWithGoogleAccessTokenViaGraphql: mocks.loginWithGoogle,
}));

const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter>{children}</MemoryRouter>;

const completeGoogleSignIn = async () => {
  renderHook(() => useGoogleSignIn(), { wrapper });
  await mocks.options?.onSuccess({ access_token: 'google-token' });
};

describe('useGoogleSignIn', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.options = null;
  });

  it('says that an invitation is required when the address has not been invited', async () => {
    mocks.loginWithGoogle.mockRejectedValue(new GraphqlRequestError(
      'An invitation is required to continue.',
      200,
      'FORBIDDEN',
      'INVITATION_REQUIRED',
    ));

    await completeGoogleSignIn();

    expect(mocks.toast).toHaveBeenCalledTimes(1);
    expect(mocks.toast).toHaveBeenCalledWith({
      title: 'An invitation is required',
      description: 'Itemize is open by invitation right now. Sign up with the email address your invitation was sent to.',
      variant: 'destructive',
    });
    expect(mocks.establishSession).not.toHaveBeenCalled();
  });

  it('reports any other failure as it always has', async () => {
    mocks.loginWithGoogle.mockRejectedValue(new Error('offline'));

    await completeGoogleSignIn();

    expect(mocks.toast).toHaveBeenCalledTimes(1);
    expect(mocks.toast).toHaveBeenCalledWith({
      title: 'Login failed',
      description: 'Failed to sign in with Google. Please try again.',
      variant: 'destructive',
    });
  });
});
