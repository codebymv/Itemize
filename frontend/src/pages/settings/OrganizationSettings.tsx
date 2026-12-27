import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { cn } from '@/lib/utils';
import { useLaunch } from '@/contexts/launch-access';
import { useNavigate } from 'react-router-dom';
import {
  Building2,
  ChevronDown,
  Crown,
  Globe2,
  History,
  Loader2,
  LogOut,
  Plus,
  RefreshCw,
  Save,
  Send,
  Settings2,
  Trash2,
  Users,
} from 'lucide-react';
import { HeaderAction } from '@/components/layout/DesktopHeaderTools';
import { EmptyState } from '@/components/feedback/EmptyState';
import { FailureNotice } from '@/components/feedback/FailureNotice';
import { UserAvatar } from '@/components/layout/UserAvatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  SettingsFieldLabel,
  SettingsGrid,
  SettingsInfoTooltip,
  SettingsLinkButton,
  SettingsSectionTitle,
  SettingsStack,
} from '@/components/settings/SettingsPrimitives';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Dialog, DialogTrigger } from '@/components/ui/dialog';
import {
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
} from '@/components/ui/modal';
import { useAuthState } from '@/contexts/AuthContext';
import { useOrganizationContext } from '@/contexts/organization-context';
import { useSubscriptionFeatures, useSubscriptionState } from '@/contexts/SubscriptionContext';
import { useToast } from '@/hooks/use-toast';
import {
  useKeyedSingleFlightAction,
  useSingleFlightAction,
} from '@/hooks/useSingleFlightAction';
import {
  useKeyedStableMutationKey,
  useStableMutationKey,
} from '@/hooks/useStableMutationKey';
import {
  createOrganization,
  deleteOrganization,
  getOrganizationActivity,
  getOrganizationInvitations,
  getOrganizationMembers,
  getViewerOrganizationAllowance,
  inviteMember,
  leaveOrganization,
  removeMember,
  resendOrganizationInvitation,
  revokeOrganizationInvitation,
  transferOrganizationOwnership,
  updateMemberRole,
  updateOrganization,
} from '@/services/contactsApi';
import type {
  OrganizationActivity,
  OrganizationAllowance,
} from '@/services/organizationsGraphql';
import { getBusiness, getBusinessPage, type Business } from '@/services/invoicesApi';
import type { JsonRecord, OrganizationInvitation, OrganizationMember } from '@/types';
import { AVAILABLE_PLANS_PATH } from '@/lib/settingsNavigation';

const TIMEZONES = [
  'UTC',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Phoenix',
  'America/Los_Angeles',
  'America/Anchorage',
  'Pacific/Honolulu',
  'Europe/London',
  'Europe/Paris',
  'Asia/Tokyo',
  'Australia/Sydney',
];

const LOCALES = [
  ['en-US', 'English (United States)'],
  ['en-CA', 'English (Canada)'],
  ['en-GB', 'English (United Kingdom)'],
  ['en-AU', 'English (Australia)'],
] as const;

const roleLabel = (role: OrganizationMember['role']) =>
  role.charAt(0).toUpperCase() + role.slice(1);

/** What the server lets a role do. In a workspace from before the plans, a member may send as well. */
const roleMeans = (role: OrganizationMember['role'], memberSends: boolean): string => {
  if (role === 'viewer') return 'Sees everything, changes nothing.';
  if (role === 'admin') return 'Sends, refunds and invites, but can’t change your plan or other admins.';
  return memberSends
    ? 'Makes and sends estimates and invoices, but can’t refund or invite.'
    : 'Makes estimates and invoices, but can’t send, refund or invite.';
};

/** Only the owner can make someone an admin. */
const roleChoices = (isOwner: boolean, memberSends: boolean) =>
  (isOwner ? ['admin', 'member', 'viewer'] as const : ['member', 'viewer'] as const).map((role) => (
    <SelectItem key={role} value={role} description={roleMeans(role, memberSends)}>{roleLabel(role)}</SelectItem>
  ));

const settingString = (settings: JsonRecord, key: string, fallback: string) =>
  typeof settings[key] === 'string' ? String(settings[key]) : fallback;

const settingId = (settings: JsonRecord, key: string) =>
  typeof settings[key] === 'number' && Number.isSafeInteger(settings[key])
    ? Number(settings[key])
    : null;

const activityDescription = (activity: OrganizationActivity): string => {
  const actor = activity.actorName || activity.actorEmail || 'A former member';
  const target = activity.targetName || activity.targetEmail || 'another member';
  const role = typeof activity.payload.role === 'string'
    ? activity.payload.role
    : 'member';
  const previousRole = typeof activity.payload.previousRole === 'string'
    ? activity.payload.previousRole
    : 'member';
  switch (activity.eventType) {
    case 'organization.created':
      return `${actor} created the organization.`;
    case 'organization.updated':
      return `${actor} updated the organization.`;
    case 'organization.member_added':
      return `${actor} added ${target} as ${role}.`;
    case 'organization.member_role_changed':
      return `${actor} changed ${target} from ${previousRole} to ${role}.`;
    case 'organization.member_removed':
      return `${actor} removed ${target} from the organization.`;
    case 'organization.member_left':
      return `${actor} left the organization.`;
    case 'organization.invitation_created':
      return `${actor} invited ${target} as ${role}.`;
    case 'organization.invitation_resent':
      return `${actor} resent ${target}'s invitation.`;
    case 'organization.invitation_revoked':
      return `${actor} revoked ${target}'s invitation.`;
    case 'organization.invitation_accepted':
      return `${target} joined the organization as ${role}.`;
    case 'organization.ownership_transferred':
      return `${actor} transferred organization ownership to ${target}.`;
    default:
      return `${actor} changed the organization.`;
  }
};

export function OrganizationSettings({
  setSaveButton,
}: {
  setSaveButton?: (button: ReactNode) => void;
}) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { currentUser } = useAuthState();
  const { subscription, isLoading: subscriptionLoading, isSubscribed } = useSubscriptionState();
  const { refreshSubscription } = useSubscriptionFeatures();
  const {
    organization,
    organizationId,
    organizations,
    refresh,
    selectOrganization,
  } = useOrganizationContext();
  const [name, setName] = useState('');
  const [timezone, setTimezone] = useState('UTC');
  const [locale, setLocale] = useState('en-US');
  const [defaultBusinessId, setDefaultBusinessId] = useState<number | null>(null);
  const [members, setMembers] = useState<OrganizationMember[]>([]);
  const [invitations, setInvitations] = useState<OrganizationInvitation[]>([]);
  const [activity, setActivity] = useState<OrganizationActivity[]>([]);
  const [activityExpanded, setActivityExpanded] = useState(false);
  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [businessProfilesAvailable, setBusinessProfilesAvailable] = useState(true);
  const [loading, setLoading] = useState(true);
  const [detailsLoadError, setDetailsLoadError] = useState(false);
  const { pending: saving, run: runSave } = useSingleFlightAction();
  const [memberSaving, setMemberSaving] = useState(false);
  const [memberActionId, setMemberActionId] = useState<number | null>(null);
  const {
    isPending: invitationActionPending,
    run: runInvitationAction,
  } = useKeyedSingleFlightAction<number>();
  const resendInvitationAttempt = useKeyedStableMutationKey<number>('organization-invitation-resend');
  const revokeInvitationAttempt = useKeyedStableMutationKey<number>('organization-invitation-revoke');
  const inviteMemberAttempt = useStableMutationKey('organization-invitation-create');
  const memberRoleAttempt = useKeyedStableMutationKey<number>('organization-member-role');
  const removeMemberAttempt = useKeyedStableMutationKey<number>('organization-member-remove');
  const transferOwnershipAttempt = useKeyedStableMutationKey<number>('organization-transfer-ownership');
  const lifecycleAttempt = useKeyedStableMutationKey<'leave' | 'delete'>('organization-lifecycle');
  const [email, setEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'admin' | 'member' | 'viewer'>('member');
  const [lifecycleAction, setLifecycleAction] = useState<'leave' | 'delete' | null>(null);
  const [deleteConfirmation, setDeleteConfirmation] = useState('');
  const [allowance, setAllowance] = useState<OrganizationAllowance | null>(null);
  const [allowanceLoading, setAllowanceLoading] = useState(true);
  const [createOrganizationOpen, setCreateOrganizationOpen] = useState(false);
  const [organizationName, setOrganizationName] = useState('');
  const [creatingOrganization, setCreatingOrganization] = useState(false);
  const createOrganizationAttempt = useStableMutationKey('organization-create');

  const currentRole = organization?.role ?? 'viewer';
  const canManage = currentRole === 'owner' || currentRole === 'admin';
  const isOwner = currentRole === 'owner';
  const access = useLaunch();
  const teamOffered = access.has('team');
  const memberSends = access.has('membersSend');
  const currentUserId = Number(currentUser?.uid);
  const memberLimit = subscription?.limits?.users;
  const hasMemberLimit = typeof memberLimit === 'number' && memberLimit >= 0;
  const activeInvitationCount = invitations.filter((invitation) => invitation.status === 'pending').length;
  const usedSeats = members.length + activeInvitationCount;
  const memberLimitReached = hasMemberLimit && usedSeats >= memberLimit;
  const showMembers = teamOffered || members.length > 1 || invitations.length > 0;
  const timezoneSaved = Boolean(organization && settingString(organization.settings, 'timezone', ''));
  const visibleActivity = activityExpanded ? activity : activity.slice(0, 3);

  useEffect(() => {
    if (!organization) return;
    const browserTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const browserLocale = navigator.language || 'en-US';
    setName(organization.name);
    setTimezone(settingString(organization.settings, 'timezone', browserTimezone));
    setLocale(settingString(organization.settings, 'locale', browserLocale));
    setDefaultBusinessId(settingId(organization.settings, 'defaultBusinessId'));
  }, [organization]);

  const loadDetails = useCallback(async () => {
    if (!organizationId || !organization) return;
    setLoading(true);
    setDetailsLoadError(false);
    const configuredDefaultBusinessId = settingId(
      organization.settings,
      'defaultBusinessId',
    );
    const loadBusinessChoices = async (): Promise<Business[]> => {
      const firstPage = await getBusinessPage(1, 100, organizationId);
      if (
        configuredDefaultBusinessId == null
        || firstPage.businesses.some(
          (business) => business.id === configuredDefaultBusinessId,
        )
      ) {
        return firstPage.businesses;
      }
      try {
        const configuredBusiness = await getBusiness(
          configuredDefaultBusinessId,
          organizationId,
        );
        return [...firstPage.businesses, configuredBusiness];
      } catch {
        return firstPage.businesses;
      }
    };
    try {
      const [membersResult, invitationsResult, businessesResult, activityResult] = await Promise.allSettled([
        getOrganizationMembers(organizationId),
        canManage ? getOrganizationInvitations(organizationId) : Promise.resolve([]),
        loadBusinessChoices(),
        canManage ? getOrganizationActivity(organizationId, 20) : Promise.resolve([]),
      ]);
      if (membersResult.status === 'rejected') throw membersResult.reason;
      setMembers(membersResult.value);
      if (invitationsResult.status === 'fulfilled') {
        setInvitations(invitationsResult.value);
      } else {
        setInvitations([]);
      }
      if (businessesResult.status === 'fulfilled') {
        setBusinesses(businessesResult.value);
        setBusinessProfilesAvailable(true);
      } else {
        setBusinesses([]);
        setBusinessProfilesAvailable(false);
      }
      setActivity(activityResult.status === 'fulfilled' ? activityResult.value : []);
    } catch (error) {
      setDetailsLoadError(true);
    } finally {
      setLoading(false);
    }
  }, [canManage, organization, organizationId]);

  useEffect(() => {
    void loadDetails();
  }, [loadDetails]);

  useEffect(() => {
    setActivityExpanded(false);
  }, [organizationId]);

  const loadAllowance = useCallback(async () => {
    setAllowanceLoading(true);
    try {
      setAllowance(await getViewerOrganizationAllowance());
    } catch (error) {
      setAllowance(null);
      toast({
        title: 'Organization allowance unavailable',
        description: error instanceof Error ? error.message : 'Could not load organization ownership details.',
        variant: 'destructive',
      });
    } finally {
      setAllowanceLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadAllowance();
  }, [loadAllowance]);

  const availableTimezones = useMemo(() => {
    return TIMEZONES.includes(timezone) ? TIMEZONES : [timezone, ...TIMEZONES];
  }, [timezone]);

  const handleSave = useCallback(async () => {
    if (!organizationId || !organization || !canManage) return;
    if (!name.trim()) {
      toast({ title: 'Organization name required', variant: 'destructive' });
      return;
    }
    await runSave(async () => {
      try {
        const settings: JsonRecord = {
          ...organization.settings,
          timezone,
          locale,
          defaultBusinessId,
        };
        await updateOrganization(organizationId, { name: name.trim(), settings });
        await refresh();
        toast({ title: 'Organization saved' });
      } catch (error) {
        toast({
          title: 'Could not save organization',
          description: error instanceof Error ? error.message : 'Please try again.',
          variant: 'destructive',
        });
      }
    });
  }, [canManage, defaultBusinessId, locale, name, organization, organizationId, refresh, runSave, timezone, toast]);

  useEffect(() => {
    if (!setSaveButton) return;

    if (!canManage) {
      setSaveButton(null);
      return () => setSaveButton(null);
    }

    setSaveButton(
      <HeaderAction
        label={saving ? 'Saving…' : 'Save changes'}
        onClick={() => void handleSave()}
        disabled={saving}
        busy={saving}
        icon={saving
          ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
          : <Save aria-hidden="true" className="h-4 w-4" />}
      />,
    );

    return () => setSaveButton(null);
  }, [canManage, handleSave, saving, setSaveButton]);

  const handleCreateOrganization = async () => {
    const trimmedName = organizationName.trim();
    if (!trimmedName || !allowance?.canCreate) return;
    const idempotencyKey = createOrganizationAttempt.begin(
      JSON.stringify({ name: trimmedName }),
    );
    if (!idempotencyKey) return;
    setCreatingOrganization(true);
    let created: Awaited<ReturnType<typeof createOrganization>> | null = null;
    try {
      created = await createOrganization({ name: trimmedName }, idempotencyKey);
      createOrganizationAttempt.reset();
      setOrganizationName('');
      setCreateOrganizationOpen(false);
      toast({ title: `${created.name} created`, description: 'Your new organization starts on Free.' });
    } catch (error) {
      createOrganizationAttempt.release();
      toast({
        title: 'Could not create organization',
        description: error instanceof Error ? error.message : 'Please try again.',
        variant: 'destructive',
      });
    } finally {
      setCreatingOrganization(false);
    }
    if (!created) return;
    try {
      await refresh();
      await selectOrganization(created.id);
      await loadAllowance();
    } catch {
      toast({
        title: `${created.name} was created`,
        description: 'Refresh to switch to the new organization.',
      });
    }
  };

  const handleAddMember = async () => {
    if (!organizationId || !email.trim() || !canManage) return;
    const normalizedEmail = email.trim().toLowerCase();
    const idempotencyKey = inviteMemberAttempt.begin(
      JSON.stringify({ organizationId, email: normalizedEmail, role: inviteRole }),
    );
    if (!idempotencyKey) return;
    setMemberSaving(true);
    try {
      const invitation = await inviteMember(
        organizationId, normalizedEmail, inviteRole, idempotencyKey,
      );
      inviteMemberAttempt.reset();
      setEmail('');
      setInvitations((current) => [
        invitation,
        ...current.filter((entry) => entry.id !== invitation.id),
      ]);
      toast({
        title: invitation.delivery_sent ? 'Invitation sent' : 'Invitation created',
        description: invitation.delivery_sent
          ? `A secure link was sent to ${invitation.email}.`
          : 'Email unavailable. Resend when delivery returns.',
      });
      void loadDetails();
    } catch (error) {
      inviteMemberAttempt.release();
      toast({
        title: 'Could not send invitation',
        description: error instanceof Error ? error.message : 'Please try again.',
        variant: 'destructive',
      });
    } finally {
      setMemberSaving(false);
    }
  };

  const handleInvitationAction = async (
    invitation: OrganizationInvitation,
    action: 'resend' | 'revoke',
  ) => {
    if (!organizationId) return;
    await runInvitationAction(invitation.id, async () => {
      const fingerprint = JSON.stringify({
        organizationId,
        invitationId: invitation.id,
      });
      const mutationKey = action === 'resend'
        ? resendInvitationAttempt.begin(invitation.id, fingerprint)
        : revokeInvitationAttempt.begin(invitation.id, fingerprint);
      if (!mutationKey) return;
      try {
        if (action === 'resend') {
          const resent = await resendOrganizationInvitation(
            organizationId, invitation.id, mutationKey,
          );
          resendInvitationAttempt.reset(invitation.id);
          setInvitations((current) => current.map((entry) =>
            entry.id === resent.id ? resent : entry,
          ));
          toast({
            title: resent.delivery_sent ? 'Invitation resent' : 'Invitation renewed',
            description: resent.delivery_sent
              ? `A new secure link was sent to ${invitation.email}.`
              : 'Link renewed, but email delivery is unavailable.',
          });
        } else {
          await revokeOrganizationInvitation(
            organizationId, invitation.id, mutationKey,
          );
          revokeInvitationAttempt.reset(invitation.id);
          setInvitations((current) => current.filter((entry) => entry.id !== invitation.id));
          toast({ title: 'Invitation revoked' });
        }
        void loadDetails();
      } catch (error) {
        if (action === 'resend') resendInvitationAttempt.release(invitation.id);
        else revokeInvitationAttempt.release(invitation.id);
        toast({
          title: action === 'resend' ? 'Could not resend invitation' : 'Could not revoke invitation',
          description: error instanceof Error ? error.message : 'Please try again.',
          variant: 'destructive',
        });
      }
    });
  };

  const handleRoleChange = async (member: OrganizationMember, role: string) => {
    if (!organizationId) return;
    const idempotencyKey = memberRoleAttempt.begin(
      member.id,
      JSON.stringify({ organizationId, memberId: member.id, role }),
    );
    if (!idempotencyKey) return;
    setMemberActionId(member.id);
    try {
      const updated = await updateMemberRole(
        organizationId, member.id, role, idempotencyKey,
      );
      memberRoleAttempt.reset(member.id);
      setMembers((current) => current.map((entry) =>
        entry.id === updated.id ? updated : entry,
      ));
      toast({ title: 'Role updated' });
      void loadDetails();
    } catch (error) {
      memberRoleAttempt.release(member.id);
      toast({
        title: 'Could not update role',
        description: error instanceof Error ? error.message : 'Please try again.',
        variant: 'destructive',
      });
    } finally {
      setMemberActionId(null);
    }
  };

  const handleRemove = async (member: OrganizationMember) => {
    if (!organizationId) return;
    const idempotencyKey = removeMemberAttempt.begin(
      member.id,
      JSON.stringify({ organizationId, memberId: member.id }),
    );
    if (!idempotencyKey) return;
    setMemberActionId(member.id);
    try {
      await removeMember(organizationId, member.id, idempotencyKey);
      removeMemberAttempt.reset(member.id);
      setMembers((current) => current.filter((entry) => entry.id !== member.id));
      toast({ title: 'Member removed' });
      void loadDetails();
    } catch (error) {
      removeMemberAttempt.release(member.id);
      toast({
        title: 'Could not remove member',
        description: error instanceof Error ? error.message : 'Please try again.',
        variant: 'destructive',
      });
    } finally {
      setMemberActionId(null);
    }
  };

  const handleTransferOwnership = async (member: OrganizationMember) => {
    if (!organizationId || !isOwner) return;
    const idempotencyKey = transferOwnershipAttempt.begin(
      member.id,
      JSON.stringify({ organizationId, memberId: member.id }),
    );
    if (!idempotencyKey) return;
    setMemberActionId(member.id);
    try {
      const transferred = await transferOrganizationOwnership(
        organizationId, member.id, idempotencyKey,
      );
      transferOwnershipAttempt.reset(member.id);
      setMembers((current) => current.map((entry) => {
        if (entry.id === transferred.id) return transferred;
        return entry.role === 'owner' ? { ...entry, role: 'admin' } : entry;
      }));
      toast({ title: `Ownership transferred to ${member.user_name || member.email}` });
      void Promise.all([
        refresh(), loadDetails(), loadAllowance(), refreshSubscription(),
      ]).catch(() => {
        toast({
          title: 'Ownership transferred',
          description: 'Refresh to load the latest organization access and billing state.',
        });
      });
    } catch (error) {
      transferOwnershipAttempt.release(member.id);
      toast({
        title: 'Could not transfer ownership',
        description: error instanceof Error ? error.message : 'Please try again.',
        variant: 'destructive',
      });
    } finally {
      setMemberActionId(null);
    }
  };

  const handleLifecycle = async (action: 'leave' | 'delete') => {
    if (!organizationId) return;
    const idempotencyKey = lifecycleAttempt.begin(
      action,
      JSON.stringify({ organizationId, action }),
    );
    if (!idempotencyKey) return;
    setLifecycleAction(action);
    try {
      if (action === 'delete') await deleteOrganization(organizationId, idempotencyKey);
      else await leaveOrganization(organizationId, idempotencyKey);
      lifecycleAttempt.reset(action);
    } catch (error) {
      lifecycleAttempt.release(action);
      toast({
        title: action === 'delete' ? 'Could not delete organization' : 'Could not leave organization',
        description: error instanceof Error ? error.message : 'Please try again.',
        variant: 'destructive',
      });
      setLifecycleAction(null);
      return;
    }
    toast({ title: action === 'delete' ? 'Organization deleted' : 'Organization left' });
    try {
      await Promise.all([refresh(), refreshSubscription()]);
    } catch {
      toast({
        title: action === 'delete' ? 'Organization deleted' : 'Organization left',
        description: 'Refresh to load your current organization.',
      });
    } finally {
      setLifecycleAction(null);
    }
    navigate('/canvas');
  };

  if (!organization || !organizationId) {
    return <div className="h-48 animate-pulse rounded-lg border bg-muted/40" />;
  }

  return (
    <div className="flex flex-col gap-6">
      {detailsLoadError ? (
        <FailureNotice
          title="Some organization details are unavailable"
          description="We couldn't refresh members and related organization activity."
          onRetry={() => void loadDetails()}
        />
      ) : null}

      <SettingsGrid>
        <SettingsStack fill>
          <Card>
            <CardHeader>
              <SettingsSectionTitle icon={Building2}>Organization details</SettingsSectionTitle>
            </CardHeader>
            <CardContent surface="inset" className="@container space-y-5">
              <div className="grid gap-2">
                <SettingsFieldLabel
                  htmlFor="organization-name"
                  help="Used inside Itemize. Customer-facing documents use the business identity selected below."
                  helpLabel="About organization names"
                >
                  Organization name
                </SettingsFieldLabel>
                <Input
                  id="organization-name"
                  value={name}
                  maxLength={255}
                  disabled={!canManage || saving}
                  onChange={(event) => setName(event.target.value)}
                />
              </div>

              <div className="grid gap-4 @[28rem]:grid-cols-2">
                <div className="grid gap-2">
                  <SettingsFieldLabel
                    htmlFor="organization-timezone"
                    help="Invoices turn overdue and estimates expire at midnight in this time zone."
                    helpLabel="About the time zone"
                  >
                    Time zone
                  </SettingsFieldLabel>
                  <Select value={timezone} onValueChange={setTimezone} disabled={!canManage || saving}>
                    <SelectTrigger
                      id="organization-timezone"
                      aria-describedby={timezoneSaved ? undefined : 'organization-timezone-unsaved'}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {availableTimezones.map((value) => <SelectItem key={value} value={value}>{value}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  {organization && !timezoneSaved && (
                    <p id="organization-timezone-unsaved" className="text-sm text-muted-foreground">
                      {canManage
                        ? 'No time zone is saved yet. Press Save changes to use the one shown. Until then, invoices turn overdue some hours after your midnight.'
                        : 'No time zone is saved yet. An owner or admin can save one here.'}
                    </p>
                  )}
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="organization-locale">Locale</Label>
                  <Select value={locale} onValueChange={setLocale} disabled={!canManage || saving}>
                    <SelectTrigger id="organization-locale"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {!LOCALES.some(([value]) => value === locale) && <SelectItem value={locale}>{locale}</SelectItem>}
                      {LOCALES.map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="grid gap-2">
                <SettingsFieldLabel
                  id="default-business-label"
                  htmlFor="default-business"
                  help="Used for new estimates and offered first for new invoices."
                  helpLabel="About the default business identity"
                >
                  Default business identity
                </SettingsFieldLabel>
                {businessProfilesAvailable && businesses.length > 0 ? (
                  <Select
                    value={defaultBusinessId?.toString() ?? 'organization'}
                    onValueChange={(value) => setDefaultBusinessId(value === 'organization' ? null : Number(value))}
                    disabled={!canManage || saving}
                  >
                    <SelectTrigger id="default-business" aria-label="Default business identity"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="organization">Use organization name</SelectItem>
                      {businesses.map((business) => (
                        <SelectItem key={business.id} value={business.id.toString()}>{business.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : loading || subscriptionLoading ? (
                  <div className="h-11 animate-pulse rounded-md bg-muted/50" />
                ) : !isSubscribed ? (
                  <SettingsLinkButton className="justify-between" onClick={() => navigate(AVAILABLE_PLANS_PATH)}>
                    Unlock business profiles
                  </SettingsLinkButton>
                ) : businessProfilesAvailable ? (
                  <Button type="button" variant="outline" className="justify-start" onClick={() => navigate('/payment-settings')}>
                    <Plus className="text-icon-accent" />
                    Add a business profile
                  </Button>
                ) : (
                  <Button type="button" variant="outline" className="justify-start" onClick={() => void loadDetails()}>
                    <RefreshCw className="text-icon-accent" />
                    Retry loading business profiles
                  </Button>
                )}
              </div>

              {canManage && !setSaveButton && (
                <div className="flex justify-end">
                  <Button onClick={() => void handleSave()} disabled={saving} aria-busy={saving || undefined}>
                    {saving ? <Loader2 className="animate-spin" /> : <Save />}
                    Save changes
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex-row items-center justify-between space-y-0">
              <SettingsSectionTitle icon={Globe2}>Your organizations</SettingsSectionTitle>
              {allowance && (
                <Badge className="!-my-1" variant={allowance.canCreate ? 'secondary' : 'outline'}>
                  {allowance.limit < 0
                    ? `${allowance.ownedCount} owned · Unlimited`
                    : `${allowance.ownedCount} of ${allowance.limit} owned`}
                </Badge>
              )}
            </CardHeader>
            <CardContent surface="inset" className="@container">
              <div className="flex flex-col gap-4 @[30rem]:flex-row @[30rem]:items-center @[30rem]:justify-between">
                <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
                  <div className="flex items-center gap-1.5">
                    <p className="text-sm text-muted-foreground">
                      You belong to {organizations.length} {organizations.length === 1 ? 'org' : 'orgs'} and own{' '}
                      {allowanceLoading ? '…' : allowance?.ownedCount ?? '—'}.
                    </p>
                    <SettingsInfoTooltip label="How organization ownership limits work">
                      Your highest active plan sets how many organizations you can own: Free 1,
                      Solo 3, and Studio unlimited. Each organization keeps separate members,
                      billing, features, and Workspace content.
                    </SettingsInfoTooltip>
                  </div>
                  {!access.invited ? (
                    <p className="text-sm text-muted-foreground">
                      An invitation is needed to create another organization.
                    </p>
                  ) : allowance && !allowance.canCreate && allowance.limit >= 0 && (
                    <p className="w-fit rounded-md border border-amber-500/30 bg-amber-500/5 px-2.5 py-1 text-sm text-muted-foreground">
                      Upgrade or transfer ownership.
                    </p>
                  )}
                </div>
                {!access.invited ? null : allowance?.canCreate ? (
                  <Dialog
                    open={createOrganizationOpen}
                    onOpenChange={(open) => {
                      if (!open && creatingOrganization) return;
                      if (!open) createOrganizationAttempt.reset();
                      setCreateOrganizationOpen(open);
                    }}
                  >
                    <DialogTrigger asChild>
                      <Button type="button" className="w-fit shrink-0" disabled={allowanceLoading}>
                        <Plus />
                        New organization
                      </Button>
                    </DialogTrigger>
                    <ModalContent size="md">
                      <ModalHeader
                        title="Create an organization"
                        description="Starts on the Free plan."
                      />
                      <ModalBody className="grid gap-2">
                        <Label htmlFor="new-organization-name">New organization name</Label>
                        <Input
                          id="new-organization-name"
                          value={organizationName}
                          maxLength={255}
                          autoFocus
                          disabled={creatingOrganization}
                          onChange={(event) => setOrganizationName(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') void handleCreateOrganization();
                          }}
                        />
                      </ModalBody>
                      <ModalFooter>
                        <Button
                          type="button"
                          onClick={() => void handleCreateOrganization()}
                          disabled={creatingOrganization || !organizationName.trim()}
                        >
                          {creatingOrganization && <Loader2 className="animate-spin" />}
                          Create organization
                        </Button>
                      </ModalFooter>
                    </ModalContent>
                  </Dialog>
                ) : allowance ? (
                  <SettingsLinkButton className="w-fit shrink-0" onClick={() => navigate(AVAILABLE_PLANS_PATH)}>
                    Review plans
                  </SettingsLinkButton>
                ) : null}
              </div>
            </CardContent>
          </Card>

          {showMembers && (
            <Card>
              <CardHeader className="flex-row items-center justify-between space-y-0">
                <SettingsSectionTitle icon={Users}>
                  <span className="flex items-center gap-1.5">
                    Members
                    {canManage && (
                      <SettingsInfoTooltip label="About organization seats and invitations">
                        Pending invitations reserve a seat and expire after seven days. Expiration
                        dates appear in the invitation list.
                      </SettingsInfoTooltip>
                    )}
                  </span>
                </SettingsSectionTitle>
                {hasMemberLimit && (
                  <Badge className="!-my-1" variant={memberLimitReached ? 'outline' : 'secondary'}>
                    {usedSeats} of {memberLimit} seats
                  </Badge>
                )}
              </CardHeader>
              <CardContent surface="inset" className="@container space-y-4">
                {canManage && teamOffered && (
                  <div className="grid gap-2 @[20rem]:grid-cols-[9rem_minmax(0,1fr)] @[34rem]:grid-cols-[minmax(0,1fr)_9rem_auto]">
                    <Label htmlFor="member-email" className="sr-only">Member email</Label>
                    <Input
                      id="member-email"
                      type="email"
                      value={email}
                      placeholder="teammate@example.com"
                      aria-label="Member email"
                      className="@[20rem]:col-span-2 @[34rem]:col-span-1"
                      disabled={memberLimitReached}
                      onChange={(event) => setEmail(event.target.value)}
                    />
                    <Label htmlFor="member-role" className="sr-only">Member role</Label>
                    <Select
                      value={inviteRole}
                      onValueChange={(value) => setInviteRole(value as typeof inviteRole)}
                      disabled={memberLimitReached}
                    >
                      <SelectTrigger id="member-role" aria-label="Member role" aria-describedby="member-role-means"><SelectValue /></SelectTrigger>
                      <SelectContent>{roleChoices(isOwner, memberSends)}</SelectContent>
                    </Select>
                    <p id="member-role-means" className="text-sm text-muted-foreground @[20rem]:order-last @[20rem]:col-span-full">{roleMeans(inviteRole, memberSends)}</p>
                    <Button
                      onClick={() => void handleAddMember()}
                      disabled={memberSaving || memberLimitReached || !email.trim()}
                    >
                      {memberSaving ? <Loader2 className="animate-spin" /> : <Plus />}
                      {memberLimitReached ? 'Plan limit reached' : 'Send invite'}
                    </Button>
                  </div>
                )}

                {canManage && invitations.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-sm font-medium">Pending invitations</p>
                    <div className="divide-y rounded-lg border">
                      {invitations.map((invitation) => (
                        <div key={invitation.id} className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center">
                          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-primary/10 text-icon-accent">
                            <Send className="h-4 w-4" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium">{invitation.email}</p>
                            <p className="text-xs text-muted-foreground">
                              {invitation.status === 'expired'
                                ? 'Expired — resend to issue a new secure link'
                                : `Expires ${new Date(invitation.expires_at).toLocaleDateString()}`}
                            </p>
                          </div>
                          <Badge variant={invitation.status === 'expired' ? 'outline' : 'secondary'}>
                            {invitation.status === 'expired' ? 'Expired' : roleLabel(invitation.role)}
                          </Badge>
                          <div className="flex items-center gap-1">
                            {teamOffered && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                aria-label={`Resend invitation to ${invitation.email}`}
                                disabled={invitationActionPending(invitation.id)}
                                onClick={() => void handleInvitationAction(invitation, 'resend')}
                              >
                                {invitationActionPending(invitation.id)
                                  ? <Loader2 className="h-4 w-4 animate-spin" />
                                  : <RefreshCw className="h-4 w-4" />}
                              </Button>
                            )}
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              aria-label={`Revoke invitation to ${invitation.email}`}
                              disabled={invitationActionPending(invitation.id)}
                              onClick={() => void handleInvitationAction(invitation, 'revoke')}
                            >
                              <Trash2 className="h-4 w-4 text-destructive" />
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {loading ? (
                  <div className="h-24 animate-pulse rounded-lg bg-muted/50" />
                ) : (
                  <div className="divide-y rounded-lg border">
                    {members.map((member) => {
                      const isSelf = member.user_id === currentUserId;
                      const canEdit = canManage && member.role !== 'owner' && !isSelf &&
                        (isOwner || member.role !== 'admin');
                      const canChooseRole = canEdit && teamOffered;
                      const canTransfer = teamOffered && isOwner && member.role !== 'owner' && !isSelf &&
                        Boolean(member.joined_at);
                      return (
                        <div key={member.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 p-3">
                          <div className="flex min-w-0 flex-auto items-center gap-3">
                            <UserAvatar avatarKey={isSelf ? currentUser?.avatarKey : member.avatar_key} name={member.user_name} email={member.email} className="h-9 w-9 shrink-0" />
                            <div className="min-w-0 [overflow-wrap:anywhere]">
                              <p className="text-sm font-medium">{member.user_name || member.email || 'Member'}</p>
                              {member.user_name && <p className="text-xs text-muted-foreground">{member.email}</p>}
                            </div>
                          </div>
                          <div className={cn(
                            'ml-auto flex shrink-0 items-center gap-1 sm:gap-2',
                            canChooseRole && 'w-full @[17rem]:pl-12 @[30rem]:w-auto @[30rem]:pl-0',
                          )}>
                            {canChooseRole ? (
                              <Select
                                value={member.role}
                                onValueChange={(value) => void handleRoleChange(member, value)}
                                disabled={memberActionId === member.id}
                              >
                                <SelectTrigger className="mr-auto h-9 w-28" aria-label={`Role for ${member.email}`}><SelectValue /></SelectTrigger>
                                <SelectContent>{roleChoices(isOwner, memberSends)}</SelectContent>
                              </Select>
                            ) : (
                              <Badge variant="secondary">{roleLabel(member.role)}</Badge>
                            )}
                            {canTransfer && (
                              <AlertDialog>
                                <AlertDialogTrigger asChild>
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    aria-label={`Transfer ownership to ${member.email}`}
                                    disabled={memberActionId === member.id}
                                  >
                                    <Crown className="h-4 w-4 text-amber-700 dark:text-amber-300" />
                                  </Button>
                                </AlertDialogTrigger>
                                <AlertDialogContent>
                                  <AlertDialogHeader>
                                    <AlertDialogTitle>
                                      Transfer ownership to {member.user_name || member.email}?
                                    </AlertDialogTitle>
                                    <AlertDialogDescription>
                                      They will become the organization owner. You will remain a member with the Admin role.
                                    </AlertDialogDescription>
                                  </AlertDialogHeader>
                                  <AlertDialogFooter>
                                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                                    <AlertDialogAction
                                      onClick={() => void handleTransferOwnership(member)}
                                      disabled={memberActionId !== null}
                                    >
                                      Transfer ownership
                                    </AlertDialogAction>
                                  </AlertDialogFooter>
                                </AlertDialogContent>
                              </AlertDialog>
                            )}
                            {canEdit && (
                              <AlertDialog>
                                <AlertDialogTrigger asChild>
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    aria-label={`Remove ${member.email}`}
                                    disabled={memberActionId === member.id}
                                  >
                                    {memberActionId === member.id
                                      ? <Loader2 className="h-4 w-4 animate-spin" />
                                      : <Trash2 className="h-4 w-4 text-destructive" />}
                                  </Button>
                                </AlertDialogTrigger>
                                <AlertDialogContent>
                                  <AlertDialogHeader>
                                    <AlertDialogTitle>
                                      Remove {member.user_name || member.email}?
                                    </AlertDialogTitle>
                                    <AlertDialogDescription>
                                      They will immediately lose access to this organization and its content.
                                    </AlertDialogDescription>
                                  </AlertDialogHeader>
                                  <AlertDialogFooter>
                                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                                    <AlertDialogAction
                                      variant="destructive"
                                      onClick={() => void handleRemove(member)}
                                      disabled={memberActionId !== null}
                                    >
                                      Remove member
                                    </AlertDialogAction>
                                  </AlertDialogFooter>
                                </AlertDialogContent>
                              </AlertDialog>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </SettingsStack>

        <SettingsStack>
          {canManage && (
            <Card>
              <CardHeader>
                <SettingsSectionTitle icon={History}>Recent organization activity</SettingsSectionTitle>
              </CardHeader>
              <CardContent surface="inset">
                {loading ? (
                  <div className="h-20 animate-pulse rounded-lg bg-muted/50" />
                ) : detailsLoadError ? null : activity.length === 0 ? (
                  <EmptyState
                    icon={History}
                    kind="inline"
                    title="No organization activity yet"
                  />
                ) : (
                  <div className="divide-y rounded-lg border">
                    {visibleActivity.map((item) => {
                      const occurredAt = new Date(item.occurredAt);
                      return (
                        <div key={item.id} className="flex gap-3 p-3">
                          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-icon-accent">
                            <History className="h-4 w-4" aria-hidden="true" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium">{activityDescription(item)}</p>
                            <p className="mt-0.5 text-xs text-muted-foreground">
                              <time
                                dateTime={item.occurredAt}
                                title={occurredAt.toLocaleString(undefined, {
                                  dateStyle: 'full',
                                  timeStyle: 'short',
                                })}
                              >
                                {occurredAt.toLocaleString(undefined, {
                                  dateStyle: 'medium',
                                  timeStyle: 'short',
                                })}
                              </time>
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
                {!loading && activity.length > 3 && (
                  <Button
                    type="button"
                    variant="ghost"
                    className="mt-3"
                    aria-expanded={activityExpanded}
                    onClick={() => setActivityExpanded((expanded) => !expanded)}
                  >
                    {activityExpanded ? 'Show recent only' : `View all activity (${activity.length})`}
                    <ChevronDown
                      className={`h-4 w-4 text-icon-accent transition-transform ${activityExpanded ? 'rotate-180' : ''}`}
                      aria-hidden="true"
                    />
                  </Button>
                )}
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <SettingsSectionTitle icon={Settings2}>Manage organization</SettingsSectionTitle>
            </CardHeader>
            <CardContent surface="inset">
              {!isOwner && (
                <section className="space-y-3" aria-labelledby="leave-organization-title">
                  <div className="space-y-1.5">
                    <h3 id="leave-organization-title" className="text-sm font-medium">Leave organization</h3>
                    <p className="text-sm text-muted-foreground">
                      You lose access to its content.
                    </p>
                  </div>
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button variant="outline">
                        <LogOut aria-hidden="true" />
                        Leave organization
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Leave {organization.name}?</AlertDialogTitle>
                        <AlertDialogDescription>You will lose access to this organization&apos;s content.</AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <AlertDialogAction onClick={() => void handleLifecycle('leave')} disabled={lifecycleAction !== null}>
                          Leave organization
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                </section>
              )}
              {isOwner && (
                <section className="space-y-3" aria-labelledby="delete-organization-title">
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1.5">
                      <h3 id="delete-organization-title" className="text-sm font-medium">Delete organization</h3>
                      <SettingsInfoTooltip label="Organization deletion requirements">
                        Organizations with retained signing evidence cannot be deleted.
                        {organizations.length === 1
                          ? ' Itemize creates a new blank personal organization when one is next needed.'
                          : ''}
                      </SettingsInfoTooltip>
                    </div>
                    <p className="text-sm text-muted-foreground">
                      Its Workspace data is deleted too.
                    </p>
                  </div>
                  <AlertDialog onOpenChange={(open) => { if (!open) setDeleteConfirmation(''); }}>
                    <AlertDialogTrigger asChild>
                      <Button variant="destructive">
                        <Trash2 aria-hidden="true" />
                        Delete organization
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Delete {organization.name}?</AlertDialogTitle>
                        <AlertDialogDescription>
                          This permanently deletes the organization and all of its Workspace data.
                          Organizations containing retained signing evidence cannot be deleted.
                          {organizations.length === 1 ? ' A new blank personal organization will be created when needed.' : ''}
                        </AlertDialogDescription>
                        <div className="grid gap-2 pt-2">
                          <Label htmlFor="delete-organization-confirmation">
                            Type <span className="font-semibold text-foreground">{organization.name}</span> to confirm
                          </Label>
                          <Input
                            id="delete-organization-confirmation"
                            value={deleteConfirmation}
                            autoComplete="off"
                            onChange={(event) => setDeleteConfirmation(event.target.value)}
                          />
                        </div>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <AlertDialogAction
                          variant="destructive"
                          onClick={() => void handleLifecycle('delete')}
                          disabled={lifecycleAction !== null || deleteConfirmation !== organization.name}
                        >
                          Delete organization
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                </section>
              )}
            </CardContent>
          </Card>
        </SettingsStack>
      </SettingsGrid>
    </div>
  );
}
