import { useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useGoogleLogin } from '@react-oauth/google';
import { toast } from '@/components/ui/use-toast';
import { useAuthActions, type User } from '@/contexts/AuthContext';
import logger from '@/lib/logger';
import { loginWithGoogleAccessTokenViaGraphql } from '@/services/authGraphql';
import type { SignupMode } from '@/services/authGraphql';
import { safeLoginReturn } from '@/lib/loginReturn';
import { INVITATION_NOTICE, invitationRequired } from '@/services/launchGraphql';

/**
 * Google OAuth popup sign-in. Only use inside GoogleOAuthProvider
 * (login/register routes) so accounts.google.com/gsi/client stays off marketing.
 */
export function useGoogleSignIn() {
  const navigate = useNavigate();
  const { establishSession } = useAuthActions();
  const pendingRedirectRef = useRef<string>('/dashboard');
  const signupModeRef = useRef<SignupMode>('FREE');

  const googleLogin = useGoogleLogin({
    onSuccess: async (tokenResponse) => {
      try {
        logger.debug('auth', 'Google login successful, establishing server session');
        const userData = (await loginWithGoogleAccessTokenViaGraphql(
          tokenResponse.access_token,
          signupModeRef.current,
        )).user as unknown as User;
        establishSession(userData);

        toast({
          title: 'Welcome!',
          description: 'Successfully signed in with Google.',
        });

        const redirectTo = pendingRedirectRef.current || '/dashboard';
        pendingRedirectRef.current = '/dashboard';
        navigate(redirectTo, { replace: true });
      } catch (error) {
        logger.error('Google login failed:', error);
        if (invitationRequired(error)) {
          toast({ ...INVITATION_NOTICE, variant: 'destructive' });
          return;
        }
        toast({
          title: 'Login failed',
          description: 'Failed to sign in with Google. Please try again.',
          variant: 'destructive',
        });
      }
    },
    onError: () => {
      logger.error('Google login failed');
      toast({
        title: 'Login failed',
        description: 'Google sign-in was cancelled or failed. Please try again.',
        variant: 'destructive',
      });
    },
    scope: 'email profile',
  });

  return useCallback((redirectTo?: string, signupMode: SignupMode = 'FREE') => {
    pendingRedirectRef.current = safeLoginReturn(redirectTo, '/dashboard');
    signupModeRef.current = signupMode;
    logger.debug('auth', 'Starting Google login, will redirect to:', pendingRedirectRef.current);
    googleLogin();
  }, [googleLogin]);
}
