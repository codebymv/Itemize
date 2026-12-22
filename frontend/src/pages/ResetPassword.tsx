import React, { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { CardContent, CardFooter } from '@/components/ui/card';
import { useToast } from '@/hooks/use-toast';
import { Lock, Loader2, CheckCircle, AlertCircle, ArrowLeft } from 'lucide-react';
import { AuthCard } from '@/components/auth/AuthCard';
import { resetPasswordViaGraphql } from '@/services/authGraphql';

const getApiErrorMessage = (error: unknown, fallback: string): string => {
  const responseData = (error as { response?: { data?: { error?: string; message?: string } } })?.response?.data;
  return responseData?.error || responseData?.message ||
    (error instanceof Error ? error.message : fallback);
};

export default function ResetPassword() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { toast } = useToast();
  
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const token = searchParams.get('token');

  const passwordsMatch = !password || !confirmPassword || password === confirmPassword;
  const passwordValid = password.length >= 8 && 
    /[A-Z]/.test(password) && 
    /[a-z]/.test(password) && 
    /[0-9]/.test(password);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!token) {
      setError('Invalid reset link. Please request a new password reset.');
      return;
    }

    if (password !== confirmPassword) {
      toast({
        title: 'Passwords do not match',
        description: 'Please make sure your passwords match.',
        variant: 'destructive',
      });
      return;
    }

    if (!passwordValid) {
      toast({
        title: 'Weak password',
        description: 'Use 8+ characters with uppercase, lowercase, and a number.',
        variant: 'destructive',
      });
      return;
    }

    setLoading(true);
    setError(null);

    try {
      await resetPasswordViaGraphql(token, password);
      setSuccess(true);
      toast({
        title: 'Password reset!',
        description: 'Your password has been reset successfully.',
      });
      
      // Redirect to login after a moment
      setTimeout(() => navigate('/login'), 3000);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to reset password. The link may be invalid or expired.'));
    } finally {
      setLoading(false);
    }
  };

  const backToLogin = (
    <CardFooter className="justify-center">
      <Link to="/login" className="flex min-h-6 items-center gap-2 text-sm text-muted-foreground hover:underline">
        <ArrowLeft className="h-4 w-4" />
        Back to login
      </Link>
    </CardFooter>
  );

  if (!token || error) {
    return (
      <AuthCard
        icon={AlertCircle}
        tone="danger"
        title={token ? 'Password not changed' : 'Invalid link'}
        description={token ? error : 'This password reset link is invalid or has expired.'}
      >
        <CardContent>
          <Button asChild variant="brand" className="w-full">
            <Link to="/forgot-password">Request new link</Link>
          </Button>
        </CardContent>
        {backToLogin}
      </AuthCard>
    );
  }

  if (success) {
    return (
      <AuthCard
        icon={CheckCircle}
        tone="success"
        title="Password reset"
        description="You can now log in with your new password. Taking you to login..."
      >
        {backToLogin}
      </AuthCard>
    );
  }

  return (
    <AuthCard title="Set new password" description="Your new password must be different from previous ones">
      <form onSubmit={handleSubmit}>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="password">
              New password
            </Label>
            <div className="relative">
              <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                id="password"
                type="password"
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={8}
                className="pl-10"
              />
            </div>
            <p className="text-xs text-muted-foreground">
              At least 8 characters with uppercase, lowercase, and number
            </p>
          </div>

          <div className="space-y-2">
            <Label 
              htmlFor="confirmPassword" 
              className={passwordsMatch ? undefined : 'text-destructive'}
            >
              Confirm password
            </Label>
            <div className="relative">
              <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                id="confirmPassword"
                type="password"
                placeholder="••••••••"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
                className={`pl-10 ${!passwordsMatch ? 'border-destructive focus-visible:ring-destructive' : ''}`}
              />
            </div>
            {!passwordsMatch && (
              <p className="text-xs text-destructive">Passwords do not match</p>
            )}
          </div>
        </CardContent>

        <CardFooter className="flex flex-col gap-4">
          <Button 
            type="submit" 
            variant="brand" className="w-full"
            disabled={loading || !passwordsMatch}
          >
            {loading ? (
              <>
                <Loader2 className="animate-spin" />
                Resetting...
              </>
            ) : (
              'Reset password'
            )}
          </Button>
        </CardFooter>
      </form>
      {backToLogin}
    </AuthCard>
  );
}
