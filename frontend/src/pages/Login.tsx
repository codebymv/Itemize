import React, { useState, useEffect } from 'react';
import { Link, useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { CardContent, CardFooter } from '@/components/ui/card';
import { useToast } from '@/hooks/use-toast';
import { AuthError, useAuthActions } from '@/contexts/AuthContext';
import { GoogleOAuthGate } from '@/components/auth/GoogleOAuthGate';
import { useGoogleSignIn } from '@/hooks/useGoogleSignIn';
import { Mail, Lock, Loader2, AlertCircle } from 'lucide-react';
import { AuthCard } from '@/components/auth/AuthCard';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { safeLoginReturn } from '@/lib/loginReturn';

function LoginForm() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { toast } = useToast();
  const { loginWithEmail } = useAuthActions();
  const googleSignIn = useGoogleSignIn();
  
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  // Accept only same-origin path redirects from public handoff pages.
  const requestedRedirect = searchParams.get('redirect');
  const safeRedirect = requestedRedirect ? safeLoginReturn(requestedRedirect) : null;
  const previous = (location.state as {from?: {pathname?: string; search?: string; hash?: string}} | null)?.from;
  const from = safeRedirect || safeLoginReturn(previous?.pathname ? previous.pathname + (previous.search || '') + (previous.hash || '') : '/');
  const invitationToken = safeRedirect?.match(/^\/invite\/([a-f0-9]{64})$/)?.[1];

  // Check if redirected due to session expiration
  const sessionExpired = searchParams.get('session') === 'expired';

  // Show session expired message
  useEffect(() => {
    if (sessionExpired) {
      toast({
        title: 'Session has expired',
        description: 'Please sign in again to continue.',
        variant: 'destructive',
      });
    }
  }, [sessionExpired, toast]);

  const handleEmailLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);

    try {
      await loginWithEmail(email, password);
      toast({
        title: 'Welcome back!',
        description: 'You have been logged in successfully.',
      });
      navigate(from, { replace: true });
    } catch (error) {
      // Handle email not verified
      if (error instanceof AuthError && error.code === 'EMAIL_NOT_VERIFIED') {
        toast({
          title: 'Email not verified',
          description: 'Please check your email and verify your account.',
          variant: 'destructive',
        });
        const invitation = invitationToken
          ? `&invitation=${encodeURIComponent(invitationToken)}`
          : '';
        navigate(`/verify-email?email=${encodeURIComponent(email)}${invitation}`);
        return;
      }
      
      // Handle Google account
      if (error instanceof AuthError && error.code === 'GOOGLE_ACCOUNT') {
        toast({
          title: 'Google account',
        description: 'Use Google to sign in to this account.',
          variant: 'destructive',
        });
        return;
      }

      toast({
        title: 'Login failed',
        description: error instanceof Error ? error.message : 'Invalid email or password.',
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  };

  // The Google window can close without telling us, so the button frees itself after a second.
  useEffect(() => {
    if (!googleLoading) return;
    const timer = setTimeout(() => setGoogleLoading(false), 1000);
    return () => clearTimeout(timer);
  }, [googleLoading]);

  const handleGoogleLogin = () => {
    setGoogleLoading(true);
    googleSignIn(from);
  };

  return (
    <AuthCard
      title="Welcome back"
      description="Sign in to your Itemize account"
      notice={sessionExpired && (
        <Alert variant="destructive" className="mb-2 border-l-4 text-left">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>Session has expired</AlertDescription>
        </Alert>
      )}
    >
      <form onSubmit={handleEmailLogin}>
        <CardContent className="space-y-3">
          <div className="space-y-2">
            <Label htmlFor="email">
              Email
            </Label>
            <div className="relative">
              <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                id="email"
                type="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="pl-10"
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="password">
                Password
              </Label>
              <Link 
                to="/forgot-password" 
                className="inline-flex min-h-6 items-center text-sm text-blue-600 underline hover:text-blue-700 dark:text-blue-300 dark:hover:text-blue-200"
              >
                Forgot password?
              </Link>
            </div>
            <div className="relative">
              <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                id="password"
                type="password"
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className="pl-10"
              />
            </div>
          </div>
        </CardContent>

        <CardFooter className="flex flex-col gap-3">
          <Button 
            type="submit" 
            variant="brand" className="w-full"
            disabled={loading}
          >
            {loading ? (
              <>
                <Loader2 className="animate-spin" />
                Signing in...
              </>
            ) : (
              'Sign in'
            )}
          </Button>

          <div className="relative w-full">
            <div className="absolute inset-0 flex items-center">
              <span className="w-full border-t border-border" />
            </div>
            <div className="relative flex justify-center text-xs uppercase">
              <span className="px-2 bg-card text-muted-foreground">
                Or continue with
              </span>
            </div>
          </div>

          <Button
            type="button"
            variant="outline"
            className="w-full"
            onClick={handleGoogleLogin}
            disabled={googleLoading}
          >
            {googleLoading ? (
              <Loader2 className="animate-spin" />
            ) : (
              <svg viewBox="0 0 24 24">
                <path
                  d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                  fill="#4285F4"
                />
                <path
                  d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  fill="#34A853"
                />
                <path
                  d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                  fill="#FBBC05"
                />
                <path
                  d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                  fill="#EA4335"
                />
              </svg>
            )}
            Continue with Google
          </Button>

          <p className="text-sm text-center text-muted-foreground">
            Don't have an account?{' '}
            <Link to="/register" className="text-blue-600 underline hover:text-blue-700 dark:text-blue-300 dark:hover:text-blue-200">
              Sign up
            </Link>
          </p>
        </CardFooter>
      </form>
    </AuthCard>
  );
}

export default function Login() {
  return (
    <GoogleOAuthGate>
      <LoginForm />
    </GoogleOAuthGate>
  );
}
