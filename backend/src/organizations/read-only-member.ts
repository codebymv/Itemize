/**
 * A member with the role "viewer" looks at a workspace and changes nothing in it.
 *
 * Closed by default: every mutation and every writing route of a workspace is refused to them,
 * whatever its plan and its age, unless it is named here. After what is named here, nobody else
 * in the workspace sees a difference. `read-only-member-contract.spec.ts` lists both groups and
 * fails when something new is in neither.
 */
export const OPEN_TO_VIEWER: ReadonlySet<string> = new Set([
  // Lists belong to the person who writes them. The workspace only counts them against its plan.
  'createWorkspaceList',
  'dismissGetStarted',
  'markNotificationsSeen',
  'markNotificationRead',
  'markAllNotificationsRead',
  // Draws an email and stores nothing. Templates, campaigns and automations show it as they open.
  'previewEmailTemplate',
]);

export const READ_ONLY_MEMBER = 'READ_ONLY_MEMBER';
export const READ_ONLY_MESSAGE = 'You can look at this workspace, but not change it. Its owner or an admin can give you another role.';

export const refusedToReadOnly = (role: string | undefined, operation: string): boolean =>
  role?.toLowerCase() === 'viewer' && !OPEN_TO_VIEWER.has(operation);
