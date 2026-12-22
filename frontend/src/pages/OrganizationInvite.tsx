import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { CheckCircle, Loader2, Mail, Users } from 'lucide-react';
import { AuthCard } from '@/components/auth/AuthCard';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { useAuthState } from '@/contexts/AuthContext';
import { useOrganizationContext } from '@/contexts/organization-context';
import { useSubscriptionFeatures } from '@/contexts/SubscriptionContext';
import {
  acceptOrganizationInvitationViaGraphql,
  getOrganizationInvitationPreviewViaGraphql,
} from '@/services/organizationsGraphql';
import type { OrganizationInvitationPreview } from '@/types';

export default function OrganizationInvite() {
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const { currentUser, loading: authLoading } = useAuthState();
  const { refresh: refreshOrganizations } = useOrganizationContext();
  const { refreshSubscription } = useSubscriptionFeatures();
  const [preview, setPreview] = useState<OrganizationInvitationPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [accepting, setAccepting] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void getOrganizationInvitationPreviewViaGraphql(token)
      .then((value) => {
        if (active) setPreview(value);
      })
      .catch((reason) => {
        if (active) {
          setError(reason instanceof Error ? reason.message : 'This invitation is unavailable.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token]);

  const accept = async () => {
    setAccepting(true);
    setError(null);
    try {
      await acceptOrganizationInvitationViaGraphql(token);
      await refreshOrganizations();
      await refreshSubscription();
      setAccepted(true);
      setTimeout(() => navigate('/organization-settings', { replace: true }), 1200);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not accept this invitation.');
    } finally {
      setAccepting(false);
    }
  };

  const redirect = `/invite/${token}`;
  const registerUrl = preview
    ? `/register?invitation=${encodeURIComponent(token)}&email=${encodeURIComponent(preview.email)}`
    : '/register';
  const loginUrl = `/login?redirect=${encodeURIComponent(redirect)}`;

  return (
    <AuthCard
      icon={accepted ? CheckCircle : Users}
      tone={accepted ? 'success' : 'brand'}
      title={accepted ? 'Invitation accepted' : 'Join an Itemize organization'}
      description={
        preview
          ? `${preview.invited_by_name || 'A teammate'} invited you to ${preview.organization_name}.`
          : 'Checking your secure invitation…'
      }
    >
      <CardContent className="space-y-4">
        {(loading || authLoading) && (
          <div className="flex justify-center py-6">
            <Loader2 className="h-6 w-6 animate-spin text-blue-600 dark:text-blue-400" />
          </div>
        )}
        {preview && !accepted && !loading && (
          <div className="space-y-4">
            <div className="rounded-lg border bg-muted/30 p-4">
              <p className="font-medium">{preview.organization_name}</p>
              <p className="mt-1 flex items-center gap-2 text-sm text-muted-foreground">
                <Mail className="h-4 w-4" />
                {preview.email}
              </p>
              <p className="mt-2 text-sm text-muted-foreground">
                Role: {preview.role.charAt(0).toUpperCase() + preview.role.slice(1)}
              </p>
            </div>
            {preview.status === 'expired' ? (
              <p className="text-sm text-destructive">
                This invitation has expired. Ask the organization owner to resend it.
              </p>
            ) : currentUser ? (
              <Button variant="brand" className="w-full" onClick={() => void accept()} disabled={accepting}>
                {accepting && <Loader2 className="animate-spin" />}
                Accept invitation
              </Button>
            ) : (
              <div className="grid gap-2">
                <Button asChild variant="brand"><Link to={registerUrl}>Create account and join</Link></Button>
                <Button asChild variant="outline"><Link to={loginUrl}>Sign in and join</Link></Button>
              </div>
            )}
          </div>
        )}
        {error && (
          <p className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
            {error}
          </p>
        )}
      </CardContent>
    </AuthCard>
  );
}
