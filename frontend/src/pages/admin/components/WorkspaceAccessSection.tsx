import React, { type FormEvent, useEffect, useId, useState } from 'react';
import { ErrorState } from '@/components/feedback/ErrorState';
import { LoadingState } from '@/components/feedback/LoadingState';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { useSingleFlightAction } from '@/hooks/useSingleFlightAction';
import {
    getLaunchEnvironment,
    searchLaunchOrganizations,
    setLaunchEnrollment,
    type LaunchEnvironment,
    type LaunchOrganization,
    type LaunchPilot,
} from '@/services/adminLaunchGraphql';
import { enrollmentStatus } from './workspaceAccessStatus';

const TOOL_NAMES: Record<string, string> = {
    private: 'Lists and notes',
    settings: 'Settings',
    export: 'Contact export',
    crm: 'Clients',
    estimates: 'Estimates',
    invoices: 'Invoices',
    manualPayments: 'Recorded payments',
    estimateDelivery: 'Estimate email',
    invoiceDelivery: 'Invoice email',
    recurring: 'Recurring invoices',
    connect: 'Client payments',
    team: 'Team members',
    booking: 'Booking pages',
    calendarSync: 'Calendar sync',
    forms: 'Forms',
    signatures: 'Signatures',
    workflows: 'Automations',
    campaigns: 'Campaigns',
    messaging: 'Contact email',
    sms: 'Text messages',
    chat: 'Chat widget',
    social: 'Social inbox',
    reviews: 'Review requests',
    ai: 'AI suggestions',
    checkout: 'Plan purchase',
    gleam: 'Gleam',
    workspaceExtras: 'Whiteboards and wireframes',
    sharing: 'Public links',
    vault: 'Vaults',
    pipeline: 'Pipelines',
    bulk: 'Import and bulk edits',
    analytics: 'Analytics',
    branding: 'Logo upload',
    pages: 'Landing pages',
    visitorAssistant: 'Public assistant',
};

const toolName = (capability: string) => TOOL_NAMES[capability] ?? capability;
const names = (capabilities: string[]) => (capabilities.length ? capabilities.map(toolName).join(', ') : 'Nothing');
const MIN_REASON = 8;

function WorkspaceAccessSection() {
    const searchId = useId();
    const reasonId = useId();
    const { toast } = useToast();
    const { pending, run } = useSingleFlightAction();
    const [environment, setEnvironment] = useState<LaunchEnvironment | null>(null);
    const [loadError, setLoadError] = useState(false);
    const [loadAttempt, setLoadAttempt] = useState(0);
    const [search, setSearch] = useState('');
    const [searching, setSearching] = useState(false);
    const [searchError, setSearchError] = useState('');
    const [results, setResults] = useState<LaunchOrganization[] | null>(null);
    const [selected, setSelected] = useState<LaunchOrganization | null>(null);
    const [reason, setReason] = useState('');

    useEffect(() => {
        let active = true;
        setLoadError(false);
        getLaunchEnvironment().then(
            (loaded) => { if (active) setEnvironment(loaded); },
            () => { if (active) setLoadError(true); },
        );
        return () => { active = false; };
    }, [loadAttempt]);

    const find = async (event: FormEvent) => {
        event.preventDefault();
        const term = search.trim();
        if (!term || searching) return;
        setSearching(true);
        setSearchError('');
        try {
            const found = await searchLaunchOrganizations(term);
            setResults(found);
            setSelected(found.length === 1 ? found[0] : null);
        } catch (error) {
            setResults(null);
            setSelected(null);
            setSearchError(error instanceof Error ? error.message : 'The search failed.');
        } finally {
            setSearching(false);
        }
    };

    const change = (pilot: LaunchPilot, enabled: boolean) => run(async () => {
        if (!selected) return;
        try {
            const updated = await setLaunchEnrollment({
                organizationId: selected.organizationId,
                capability: pilot.capability,
                enabled,
                reason: reason.trim(),
            });
            setSelected(updated);
            setResults((current) => current?.map((entry) => (
                entry.organizationId === updated.organizationId ? updated : entry
            )) ?? null);
            toast({
                title: enabled ? 'Enrolled' : 'Enrollment withdrawn',
                description: `${toolName(pilot.capability)} for ${updated.name}`,
            });
        } catch (error) {
            toast({
                title: 'Not saved',
                description: error instanceof Error ? error.message : 'The enrollment could not be saved.',
                variant: 'destructive',
            });
        }
    });

    if (loadError) {
        return (
            <ErrorState
                kind="section"
                title="Unable to load workspace access"
                description="The launch configuration could not be read."
                onRetry={() => setLoadAttempt((attempt) => attempt + 1)}
            />
        );
    }
    if (!environment) return <LoadingState kind="section" message="Loading workspace access" className="h-64" />;

    const openPilots = environment.pilots.filter((pilot) => pilot.open).map((pilot) => pilot.capability);
    const sold = environment.pilots.filter((pilot) => pilot.selfServe).map((pilot) => pilot.capability);
    const reasonReady = Array.from(reason.trim()).length >= MIN_REASON;

    return (
        <div className="space-y-6">
            <Card>
                <CardHeader>
                    <CardTitle>This environment</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-sm">
                    {environment.preserving && (
                        <p role="status" className="rounded-md border border-border bg-muted/50 px-3 py-2">
                            Every workspace is treated as it was before the launch policy. Enrollment changes nothing here.
                        </p>
                    )}
                    <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[14rem_1fr]">
                        <dt className="text-muted-foreground">Sign-up</dt>
                        <dd>{environment.signupMode === 'open' ? 'Open to anyone' : 'By invitation'}</dd>
                        <dt className="text-muted-foreground">Every new workspace starts with</dt>
                        <dd>{environment.preserving ? 'Everything' : names(environment.defaultSet)}</dd>
                        <dt className="text-muted-foreground">Sold with a plan, no approval</dt>
                        <dd>{names(sold)}</dd>
                        <dt className="text-muted-foreground">Open for enrollment</dt>
                        <dd>{names(openPilots)}</dd>
                        <dt className="text-muted-foreground">Operator</dt>
                        <dd>{environment.operatorAvailable ? 'Available' : 'Unavailable. No pilot is usable by a new workspace.'}</dd>
                        <dt className="text-muted-foreground">Public assistant</dt>
                        <dd>{environment.visitorAssistant ? 'On' : 'Off'}</dd>
                        {environment.disabled.length > 0 && (
                            <>
                                <dt className="text-muted-foreground">Switched off for everyone</dt>
                                <dd>{names(environment.disabled)}</dd>
                            </>
                        )}
                    </dl>
                </CardContent>
            </Card>

            <Card>
                <CardHeader>
                    <CardTitle>Find a workspace</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                    <form onSubmit={(event) => void find(event)} className="flex flex-col gap-2 sm:flex-row sm:items-end">
                        <div className="min-w-0 flex-1 space-y-1">
                            <Label htmlFor={searchId}>Organization id, name or member email</Label>
                            <Input id={searchId} value={search} onChange={(event) => setSearch(event.target.value)} autoComplete="off" />
                        </div>
                        <Button type="submit" disabled={searching || !search.trim()} aria-busy={searching ? 'true' : undefined}>
                            {searching ? 'Searching...' : 'Search'}
                        </Button>
                    </form>
                    {searchError && <p role="alert" className="text-sm text-destructive">{searchError}</p>}
                    {results && results.length === 0 && (
                        <p className="text-sm text-muted-foreground">No workspace matches that search.</p>
                    )}
                    {results && results.length > 0 && (
                        <ul className="divide-y rounded-lg border" aria-label="Matching workspaces">
                            {results.map((organization) => (
                                <li key={organization.organizationId}>
                                    <button
                                        type="button"
                                        className="interaction-row flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                        aria-pressed={selected?.organizationId === organization.organizationId}
                                        onClick={() => setSelected(organization)}
                                    >
                                        <span className="min-w-0">
                                            <span className="font-medium">{organization.name}</span>
                                            <span className="text-muted-foreground"> · #{organization.organizationId}</span>
                                            {organization.ownerEmail && (
                                                <span className="block truncate text-muted-foreground">{organization.ownerEmail}</span>
                                            )}
                                        </span>
                                        <span className="flex flex-wrap items-center gap-1">
                                            <Badge variant="outline">{organization.plan}</Badge>
                                            {organization.grandfathered && <Badge variant="secondary">Predates the policy</Badge>}
                                        </span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                </CardContent>
            </Card>

            {selected && (
                <Card>
                    <CardHeader>
                        <CardTitle>{selected.name}</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-4 text-sm">
                        <p className="text-muted-foreground">
                            Plan {selected.plan}, {selected.subscriptionStatus}. {selected.cardOnFile ? 'Card on file.' : 'No card on file.'}
                        </p>
                        {selected.grandfathered ? (
                            <p role="status" className="rounded-md border border-border bg-muted/50 px-3 py-2">
                                This workspace predates the launch policy and keeps every tool. Enrollment changes nothing for it.
                            </p>
                        ) : (
                            <>
                                <div className="space-y-1">
                                    <Label htmlFor={reasonId}>Reason, recorded with your name</Label>
                                    <Input
                                        id={reasonId}
                                        value={reason}
                                        maxLength={500}
                                        disabled={pending}
                                        onChange={(event) => setReason(event.target.value)}
                                        aria-describedby={`${reasonId}-hint`}
                                    />
                                    <p id={`${reasonId}-hint`} className="text-xs text-muted-foreground">
                                        At least {MIN_REASON} characters. A tool that sends or spends also needs a card on file.
                                    </p>
                                </div>
                                <ul className="divide-y rounded-lg border" aria-label="Pilots">
                                    {environment.pilots.map((pilot) => {
                                        const status = enrollmentStatus(pilot, selected);
                                        return (
                                            <li key={pilot.capability} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                                                <span className="min-w-0">
                                                    <span className="font-medium">{toolName(pilot.capability)}</span>
                                                    <span className="block text-muted-foreground">{status.note}</span>
                                                </span>
                                                {(status.enrolled || environment.canApprove) && <Button
                                                    type="button"
                                                    size="sm"
                                                    variant={status.enrolled ? 'outline' : 'default'}
                                                    disabled={pending || !reasonReady}
                                                    aria-label={`${status.enrolled ? 'Withdraw' : 'Enroll'} ${toolName(pilot.capability)}`}
                                                    onClick={() => void change(pilot, !status.enrolled)}
                                                >
                                                    {status.enrolled ? 'Withdraw' : 'Enroll'}
                                                </Button>}
                                            </li>
                                        );
                                    })}
                                </ul>
                            </>
                        )}
                    </CardContent>
                </Card>
            )}
        </div>
    );
}

export default WorkspaceAccessSection;
