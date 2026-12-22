import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { CardContent, CardFooter } from '@/components/ui/card';
import { useToast } from '@/hooks/use-toast';
import { Mail, Loader2, CheckCircle, ArrowLeft } from 'lucide-react';
import { AuthCard } from '@/components/auth/AuthCard';
import { requestPasswordResetViaGraphql } from '@/services/authGraphql';

export default function ForgotPassword() {
  const { toast } = useToast();
  
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);

    try {
      await requestPasswordResetViaGraphql(email);
      setSent(true);
      toast({
        title: 'Reset link sent',
        description: 'Check your inbox if this email is registered.',
      });
    } catch {
      // Always show success to prevent email enumeration
      setSent(true);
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

  if (sent) {
    return (
      <AuthCard
        icon={CheckCircle}
        tone="success"
        title="Check your email"
        description={
          <>
            If an account exists for <span className="font-medium text-foreground">{email}</span>, we sent it a password
            reset link. The link expires after one hour.
          </>
        }
      >
        {backToLogin}
      </AuthCard>
    );
  }

  return (
    <AuthCard title="Forgot password?" description="No worries, we'll send you reset instructions">
      <form onSubmit={handleSubmit}>
        <CardContent className="space-y-4">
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
        </CardContent>

        <CardFooter className="flex flex-col gap-4">
          <Button 
            type="submit" 
            variant="brand" className="w-full"
            disabled={loading}
          >
            {loading ? (
              <>
                <Loader2 className="animate-spin" />
                Sending...
              </>
            ) : (
              'Send reset link'
            )}
          </Button>
        </CardFooter>
      </form>
      {backToLogin}
    </AuthCard>
  );
}
