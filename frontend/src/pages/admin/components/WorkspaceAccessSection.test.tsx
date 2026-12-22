import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as launch from '@/services/adminLaunchGraphql';
import WorkspaceAccessSection from './WorkspaceAccessSection';
import { enrollmentStatus } from './workspaceAccessStatus';

const toast = vi.fn();

vi.mock('@/hooks/use-toast', () => ({
    useToast: () => ({ toast }),
}));

vi.mock('@/services/adminLaunchGraphql', () => ({
    getLaunchEnvironment: vi.fn(),
    searchLaunchOrganizations: vi.fn(),
    setLaunchEnrollment: vi.fn(),
}));

const environment: launch.LaunchEnvironment = {
    signupMode: 'open',
    preserving: false,
    defaultSet: ['private', 'crm', 'estimates'],
    disabled: [],
    operatorAvailable: true,
    canApprove: true,
    visitorAssistant: false,
    pilots: [
        { capability: 'estimateDelivery', selfServe: false, open: true, ready: true, needsCard: true },
        { capability: 'checkout', selfServe: false, open: true, ready: true, needsCard: false },
        { capability: 'campaigns', selfServe: false, open: false, ready: true, needsCard: true },
    ],
};

const organization = (changes: Partial<launch.LaunchOrganization> = {}): launch.LaunchOrganization => ({
    organizationId: 41,
    name: 'Harbor Studio',
    ownerEmail: 'owner@example.invalid',
    grandfathered: false,
    plan: 'starter',
    subscriptionStatus: 'trialing',
    cardOnFile: false,
    enrollments: [],
    ...changes,
});

const enrolled = (capability: string): launch.LaunchEnrollment => ({
    capability, enabled: true, active: true, expiresAt: null, reason: 'Assisted first client', updatedAt: '2026-12-19T00:00:00.000Z',
});

const findWorkspace = async (term = 'owner@example.invalid') => {
    fireEvent.change(await screen.findByLabelText('Organization id, name or member email'), { target: { value: term } });
    // The search settles inside this step, so what it finds is on screen when the step ends.
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Search' })); });
};

describe('WorkspaceAccessSection', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(launch.getLaunchEnvironment).mockResolvedValue(environment);
        vi.mocked(launch.searchLaunchOrganizations).mockResolvedValue([organization()]);
    });

    it('says what this environment offers before anything is changed', async () => {
        render(<WorkspaceAccessSection />);

        expect(await screen.findByText('Open to anyone')).toBeInTheDocument();
        expect(screen.getByText('Lists and notes, Clients, Estimates')).toBeInTheDocument();
        expect(screen.getByText('Estimate email, Plan purchase')).toBeInTheDocument();
        expect(screen.getByText('Off')).toBeInTheDocument();
        expect(screen.queryByText(/Enrollment changes nothing here/)).not.toBeInTheDocument();
    });

    it('enrolls one workspace in one pilot only with a reason, and shows what is still missing', async () => {
        vi.mocked(launch.setLaunchEnrollment).mockResolvedValue(organization({ enrollments: [enrolled('estimateDelivery')] }));
        render(<WorkspaceAccessSection />);
        await findWorkspace();

        const pilots = await screen.findByRole('list', { name: 'Pilots' });
        expect(launch.searchLaunchOrganizations).toHaveBeenCalledWith('owner@example.invalid');
        expect(screen.getByText(/No card on file\./)).toBeInTheDocument();
        expect(within(pilots).getByText('Not open for enrollment in this environment')).toBeInTheDocument();

        const enroll = within(pilots).getByRole('button', { name: 'Enroll Estimate email' });
        expect(enroll).toBeDisabled();
        fireEvent.change(screen.getByLabelText('Reason, recorded with your name'), { target: { value: 'short' } });
        expect(enroll).toBeDisabled();
        fireEvent.change(screen.getByLabelText('Reason, recorded with your name'), { target: { value: '  Assisted first client  ' } });
        fireEvent.click(enroll);

        await waitFor(() => expect(launch.setLaunchEnrollment).toHaveBeenCalledWith({
            organizationId: 41, capability: 'estimateDelivery', enabled: true, reason: 'Assisted first client',
        }));
        expect(await within(pilots).findByText('Enrolled, waiting for a card on file')).toBeInTheDocument();
        expect(within(pilots).getByRole('button', { name: 'Withdraw Estimate email' })).toBeInTheDocument();
        expect(toast).toHaveBeenCalledWith({ title: 'Enrolled', description: 'Estimate email for Harbor Studio' });
    });

    it('keeps withdrawal available to responders while hiding grants', async () => {
        vi.mocked(launch.getLaunchEnvironment).mockResolvedValue({ ...environment, canApprove: false });
        vi.mocked(launch.searchLaunchOrganizations).mockResolvedValue([organization({ enrollments: [enrolled('estimateDelivery')] })]);
        render(<WorkspaceAccessSection />);
        await findWorkspace();
        expect(await screen.findByRole('button', { name: 'Withdraw Estimate email' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /^Enroll / })).not.toBeInTheDocument();
    });

    it('withdraws an enrollment', async () => {
        vi.mocked(launch.searchLaunchOrganizations).mockResolvedValue([
            organization({ cardOnFile: true, subscriptionStatus: 'active', enrollments: [enrolled('estimateDelivery')] }),
        ]);
        vi.mocked(launch.setLaunchEnrollment).mockResolvedValue(organization({
            cardOnFile: true, subscriptionStatus: 'active',
            enrollments: [{ ...enrolled('estimateDelivery'), enabled: false, active: false }],
        }));
        render(<WorkspaceAccessSection />);
        await findWorkspace('41');

        const pilots = await screen.findByRole('list', { name: 'Pilots' });
        expect(within(pilots).getByText('Enrolled and usable')).toBeInTheDocument();
        fireEvent.change(screen.getByLabelText('Reason, recorded with your name'), { target: { value: 'Pilot ended at their request' } });
        fireEvent.click(within(pilots).getByRole('button', { name: 'Withdraw Estimate email' }));

        await waitFor(() => expect(launch.setLaunchEnrollment).toHaveBeenCalledWith({
            organizationId: 41, capability: 'estimateDelivery', enabled: false, reason: 'Pilot ended at their request',
        }));
        expect(await within(pilots).findByText('Enrollment ended')).toBeInTheDocument();
    });

    it('offers no enrollment for a workspace that predates the policy', async () => {
        vi.mocked(launch.searchLaunchOrganizations).mockResolvedValue([organization({ grandfathered: true })]);
        render(<WorkspaceAccessSection />);
        await findWorkspace();

        expect(await screen.findByText(/predates the launch policy and keeps every tool/)).toBeInTheDocument();
        expect(screen.queryByRole('list', { name: 'Pilots' })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /^Enroll / })).not.toBeInTheDocument();
    });

    it('lets the operator choose when a search finds several workspaces', async () => {
        vi.mocked(launch.searchLaunchOrganizations).mockResolvedValue([
            organization(), organization({ organizationId: 42, name: 'Harbor Annex' }),
        ]);
        render(<WorkspaceAccessSection />);
        await findWorkspace('Harbor');

        const matches = await screen.findByRole('list', { name: 'Matching workspaces' });
        expect(screen.queryByRole('list', { name: 'Pilots' })).not.toBeInTheDocument();
        fireEvent.click(within(matches).getByRole('button', { name: /Harbor Annex/ }));
        expect(await screen.findByRole('list', { name: 'Pilots' })).toBeInTheDocument();
    });

    it('reports a failed save and leaves the workspace as it was', async () => {
        vi.mocked(launch.setLaunchEnrollment).mockRejectedValue(new Error('Give a reason of 8 to 500 characters'));
        render(<WorkspaceAccessSection />);
        await findWorkspace();

        const pilots = await screen.findByRole('list', { name: 'Pilots' });
        fireEvent.change(screen.getByLabelText('Reason, recorded with your name'), { target: { value: 'Assisted first client' } });
        fireEvent.click(within(pilots).getByRole('button', { name: 'Enroll Plan purchase' }));

        await waitFor(() => expect(toast).toHaveBeenCalledWith({
            title: 'Not saved', description: 'Give a reason of 8 to 500 characters', variant: 'destructive',
        }));
        expect(within(pilots).getByRole('button', { name: 'Enroll Plan purchase' })).toBeInTheDocument();
    });

    it('says so when the environment treats every workspace as before', async () => {
        vi.mocked(launch.getLaunchEnvironment).mockResolvedValue({ ...environment, preserving: true, defaultSet: [] });
        render(<WorkspaceAccessSection />);

        expect(await screen.findByText(/Enrollment changes nothing here/)).toBeInTheDocument();
        expect(screen.getByText('Everything')).toBeInTheDocument();
    });

    it('offers a retry when the configuration cannot be read', async () => {
        vi.mocked(launch.getLaunchEnvironment).mockRejectedValueOnce(new Error('offline'));
        render(<WorkspaceAccessSection />);

        fireEvent.click(await screen.findByRole('button', { name: /retry|try again/i }));
        expect(await screen.findByText('Open to anyone')).toBeInTheDocument();
    });
});

describe('enrollmentStatus', () => {
    const pilot = { capability: 'estimateDelivery', selfServe: false, open: true, ready: true, needsCard: true };

    it('names the one thing that is missing', () => {
        expect(enrollmentStatus(pilot, organization())).toEqual({ enrolled: false, note: 'Not enrolled' });
        expect(enrollmentStatus({ ...pilot, ready: false }, organization()).note).toBe('Open, but its provider or worker is not ready');
        expect(enrollmentStatus({ ...pilot, open: false }, organization({ enrollments: [enrolled('estimateDelivery')] })))
            .toEqual({ enrolled: true, note: 'Enrolled, but not open in this environment' });
        expect(enrollmentStatus(pilot, organization({ cardOnFile: true, enrollments: [enrolled('estimateDelivery')] })).note)
            .toBe('Enrolled and usable');
        expect(enrollmentStatus({ ...pilot, needsCard: false }, organization({ enrollments: [enrolled('estimateDelivery')] })).note)
            .toBe('Enrolled and usable');
    });

    it('says when a plan is all it takes', () => {
        const sold = { ...pilot, selfServe: true, open: false };
        expect(enrollmentStatus(sold, organization()).note).toBe('Sold with a plan. No enrollment needed');
        expect(enrollmentStatus({ ...sold, ready: false }, organization()).note).toBe('Sold with a plan, but its provider or worker is not ready');
    });
});
