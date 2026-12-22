import React, { useState, useEffect } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { CardContent, CardFooter } from '@/components/ui/card';
import { useToast } from '@/hooks/use-toast';
import { useAuthActions } from '@/contexts/AuthContext';
import { Mail, CheckCircle, Loader2, AlertCircle, ArrowLeft } from 'lucide-react';
import { AuthCard } from '@/components/auth/AuthCard';
import {
  resendVerificationViaGraphql,
  verifyEmailViaGraphql,
} from '@/services/authGraphql';

const getApiErrorMessage = (error: unknown, fallback: string): string => {
  const responseData = (error as { response?: { data?: { error?: string; message?: string } } })?.response?.data;
  return responseData?.error || responseData?.message ||
    (error instanceof Error ? error.message : fallback);
};

export default function VerifyEmail() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { toast } = useToast();
  const { establishSession } = useAuthActions();
  
  const [verifying, setVerifying] = useState(false);
  const [verified, setVerified] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resending, setResending] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);

  const token = searchParams.get('token');
  const email = searchParams.get('email');
  const invitationToken = searchParams.get('invitation');

  // Auto-verify if token is present
  useEffect(() => {
    if (token && !verified && !verifying) {
      handleVerify();
    }
  }, [token]);

  // Cooldown timer
  useEffect(() => {
    if (resendCooldown > 0) {
      const timer = setTimeout(() => setResendCooldown(resendCooldown - 1), 1000);
      return () => clearTimeout(timer);
    }
  }, [resendCooldown]);

  const handleVerify = async () => {
    if (!token) return;
    
    setVerifying(true);
    setError(null);

    try {
      const response = await verifyEmailViaGraphql(token);
      
      if (response.success) {
        // Set user in context if returned
        if (response.user) {
          establishSession({ ...response.user, uid: String(response.user.uid) });
        }
        
        if (invitationToken) {
          try {
            const { acceptOrganizationInvitationViaGraphql } = await import(
              '@/services/organizationsGraphql'
            );
            await acceptOrganizationInvitationViaGraphql(invitationToken);
          } catch (invitationError) {
            const message = getApiErrorMessage(
              invitationError,
              'the organization invitation could not be accepted.',
            );
            setVerified(true);
            setError(`Your email is verified, but ${message}`);
            toast({
              title: 'Email verified',
              description: 'Review the organization invitation to finish joining.',
              variant: 'destructive',
            });
            setTimeout(
              () => navigate(`/invite/${encodeURIComponent(invitationToken)}`),
              2500,
            );
            return;
          }
        }

        setVerified(true);
        toast({
          title: invitationToken ? 'Email verified and invitation accepted!' : 'Email verified!',
          description: invitationToken ? 'The organization is ready.' : 'Your account is now active.',
        });

        setTimeout(
          () => navigate(invitationToken ? '/organization-settings' : '/'),
          2000,
        );
      }
    } catch (err) {
      setError(getApiErrorMessage(err, 'Verification failed. The link may be invalid or expired.'));
    } finally {
      setVerifying(false);
    }
  };

  const handleResend = async () => {
    if (!email || resendCooldown > 0) return;
    
    setResending(true);

    try {
      await resendVerificationViaGraphql(email, invitationToken || undefined);
      toast({
        title: 'Verification email sent',
        description: 'Please check your inbox.',
      });
      setResendCooldown(60); // 60 second cooldown
    } catch (err) {
      toast({
        title: 'Failed to resend',
        description: getApiErrorMessage(err, 'Please try again later.'),
        variant: 'destructive',
      });
    } finally {
      setResending(false);
    }
  };

  const resend = email && (
    <CardContent>
      <Button
        onClick={handleResend}
        disabled={resending || resendCooldown > 0}
        variant="outline"
        className="w-full"
      >
        {resending && <Loader2 className="animate-spin" />}
        {resending ? 'Sending...' : resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend verification email'}
      </Button>
    </CardContent>
  );
  const backToLogin = (
    <CardFooter className="justify-center">
      <Link to="/login" className="flex min-h-6 items-center gap-2 text-sm text-muted-foreground hover:underline">
        <ArrowLeft className="h-4 w-4" />
        Back to login
      </Link>
    </CardFooter>
  );

  if (verifying) {
    return (
      <AuthCard busy title="Verifying your email..." description="Please wait a moment.">
        {backToLogin}
      </AuthCard>
    );
  }

  if (verified) {
    return (
      <AuthCard
        icon={CheckCircle}
        tone="success"
        title="Email verified"
        description={
          error
            ? <span className="text-destructive">{error}</span>
            : 'Your account is now active. Taking you to Itemize...'
        }
      >
        {backToLogin}
      </AuthCard>
    );
  }

  if (error) {
    return (
      <AuthCard icon={AlertCircle} tone="danger" title="Email not verified" description={error}>
        {resend}
        {backToLogin}
      </AuthCard>
    );
  }

  return (
    <AuthCard
      icon={Mail}
      title="Verify your email"
      description={
        <>
          We sent a verification link to <span className="font-medium text-foreground">{email || 'your email'}</span>.
          Click the link in the email to verify your account.
        </>
      }
    >
      {resend}
      {backToLogin}
    </AuthCard>
  );
}
