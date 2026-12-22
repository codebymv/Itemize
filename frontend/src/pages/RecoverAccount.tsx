import { useState } from 'react';
import { CheckCircle, Loader2, ShieldCheck } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { AuthCard } from '@/components/auth/AuthCard';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { recoverViewerAccountViaGraphql } from '@/services/authGraphql';

export default function RecoverAccount() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token');
  const [recovering, setRecovering] = useState(false);
  const [recovered, setRecovered] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const recover = async () => {
    if (!token) return;
    setRecovering(true);
    setError(null);
    try {
      await recoverViewerAccountViaGraphql(token);
      setRecovered(true);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : 'This recovery link is invalid or expired.',
      );
    } finally {
      setRecovering(false);
    }
  };

  return (
    <AuthCard
      icon={recovered ? CheckCircle : ShieldCheck}
      tone={recovered ? 'success' : 'brand'}
      title={recovered ? 'Account recovered' : 'Keep your Itemize account'}
      description={
        recovered
          ? 'Deletion canceled. Your data remains available.'
          : 'Cancel the scheduled deletion before the recovery window closes.'
      }
    >
      <CardContent className="space-y-4 text-center">
        {!token ? (
          <p className="text-sm text-destructive">
            This recovery link is incomplete. Use the link from your deletion email.
          </p>
        ) : error ? (
          <p className="text-sm text-destructive">{error}</p>
        ) : recovered ? (
          <p className="text-sm text-muted-foreground">
            You can sign in normally with your existing credentials.
          </p>
        ) : (
          <Button variant="brand" className="w-full" onClick={() => void recover()} disabled={recovering}>
            {recovering && <Loader2 className="animate-spin" />}
            {recovering ? 'Recovering account...' : 'Keep my account'}
          </Button>
        )}
      </CardContent>
      <CardFooter className="justify-center">
        <Link className="inline-flex min-h-6 items-center text-sm text-blue-600 dark:text-blue-300 hover:underline" to="/login">
          {recovered ? 'Sign in to Itemize' : 'Back to sign in'}
        </Link>
      </CardFooter>
    </AuthCard>
  );
}
