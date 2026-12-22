import type { LaunchOrganization, LaunchPilot } from '@/services/adminLaunchGraphql';

/** What an enrollment would do for this workspace, in the operator's words. */
export function enrollmentStatus(
    pilot: LaunchPilot,
    organization: LaunchOrganization,
): { enrolled: boolean; note: string } {
    const enrollment = organization.enrollments.find((entry) => entry.capability === pilot.capability);
    const enrolled = Boolean(enrollment?.active);
    if (pilot.selfServe) {
        if (!pilot.ready) return { enrolled, note: 'Sold with a plan, but its provider or worker is not ready' };
        return { enrolled, note: 'Sold with a plan. No enrollment needed' };
    }
    if (!pilot.open) {
        return { enrolled, note: enrolled ? 'Enrolled, but not open in this environment' : 'Not open for enrollment in this environment' };
    }
    if (!pilot.ready) {
        return { enrolled, note: enrolled ? 'Enrolled, waiting for its provider or worker' : 'Open, but its provider or worker is not ready' };
    }
    if (!enrolled) return { enrolled, note: enrollment ? 'Enrollment ended' : 'Not enrolled' };
    if (pilot.needsCard && !organization.cardOnFile) return { enrolled, note: 'Enrolled, waiting for a card on file' };
    return { enrolled, note: 'Enrolled and usable' };
}
