import { graphqlPublicRequest } from './graphqlClient';

export type RegistrationMode = 'open' | 'invite';

/** Shown wherever sign-up is refused because the address has not been invited. */
export const INVITATION_NOTICE = {
  title: 'An invitation is required',
  description: 'Itemize is open by invitation right now. Sign up with the email address your invitation was sent to.',
} as const;

/** Whether anyone may create an account, or only invited addresses. */
export const fetchRegistrationMode = async (): Promise<RegistrationMode> => {
  const data = await graphqlPublicRequest<{ registrationMode: string }, Record<string, never>>(
    'query RegistrationMode { registrationMode }',
    {},
  );
  return data.registrationMode === 'open' ? 'open' : 'invite';
};

/** True when the server refused an action because the address has not been invited. */
export const invitationRequired = (error: unknown): boolean => {
  if (!error || typeof error !== 'object') return false;
  const { code, reason } = error as { code?: unknown; reason?: unknown };
  return reason === 'INVITATION_REQUIRED' || code === 'INVITATION_REQUIRED';
};
