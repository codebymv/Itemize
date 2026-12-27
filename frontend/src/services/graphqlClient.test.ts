import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchCsrfToken, refreshAuthenticatedSession } from '@/lib/api';
import { NoAnswerError } from '@/lib/connection';
import {
  GraphqlRequestError,
  graphqlMutationRequest,
  graphqlPublicRequest,
  graphqlRequest,
} from './graphqlClient';

import { onPlanPrompt } from './planPrompt';

vi.mock('@/lib/api', () => ({
  getApiUrl: vi.fn(() => 'https://api.test.itemize'),
  fetchCsrfToken: vi.fn(),
  refreshAuthenticatedSession: vi.fn(),
}));

const response = (payload: unknown, status = 200): Response => ({
  ok: status >= 200 && status < 300,
  status,
  json: vi.fn().mockResolvedValue(payload),
} as unknown as Response);

describe('GraphQL session recovery', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(refreshAuthenticatedSession).mockResolvedValue();
    vi.mocked(fetchCsrfToken).mockResolvedValue('csrf-test-token');
    vi.stubEnv('VITE_GRAPHQL_URL', 'https://api.test.itemize/graphql');
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('asks the shell to explain a change that was refused because the plan ended, and stays quiet for a read', async () => {
    const prompted = vi.fn();
    const stop = onPlanPrompt(prompted);
    const refusal = { data: null, errors: [{ message: 'Your plan has ended.', extensions: { code: 'FORBIDDEN', reason: 'SUBSCRIPTION_REQUIRED' } }] };
    vi.mocked(fetch).mockImplementation(async () => response(refusal));

    await expect(graphqlRequest('query { estimates }', {}, 42)).rejects.toBeInstanceOf(GraphqlRequestError);
    expect(prompted).not.toHaveBeenCalled();
    await expect(graphqlMutationRequest('mutation { save }', {}, 42)).rejects.toMatchObject({ reason: 'SUBSCRIPTION_REQUIRED' });
    expect(prompted).toHaveBeenCalledExactlyOnceWith('changes');
    stop();
  });

  it('says that the role is why, when a member who may only look tries a change', async () => {
    const prompted = vi.fn();
    const stop = onPlanPrompt(prompted);
    vi.mocked(fetch).mockImplementation(async () => response({
      data: null, errors: [{ message: 'You can look at this workspace.', extensions: { code: 'FORBIDDEN', reason: 'READ_ONLY_MEMBER' } }],
    }));
    await expect(graphqlMutationRequest('mutation { save }', {}, 42)).rejects.toMatchObject({ reason: 'READ_ONLY_MEMBER' });
    expect(prompted).toHaveBeenCalledExactlyOnceWith('viewer');
    stop();
  });

  it('refreshes once and retries an operation after UNAUTHENTICATED', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(response({
        data: null,
        errors: [{ message: 'Authentication required', extensions: { code: 'UNAUTHENTICATED' } }],
      }))
      .mockResolvedValueOnce(response({ data: { readiness: 'ready' } }));

    await expect(graphqlRequest('query { readiness }', {}, 42))
      .resolves.toEqual({ readiness: 'ready' });

    expect(fetch).toHaveBeenCalledTimes(2);
    expect(refreshAuthenticatedSession).toHaveBeenCalledTimes(1);
  });

  it('does not call the user signed out when the refresh got no answer', async () => {
    vi.mocked(fetch).mockResolvedValue(response({
      data: null,
      errors: [{ message: 'Authentication required', extensions: { code: 'UNAUTHENTICATED' } }],
    }));
    vi.mocked(refreshAuthenticatedSession).mockRejectedValue(new NoAnswerError());

    const failure = await graphqlRequest('query { readiness }', {}, 42).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(NoAnswerError);
    expect(failure).not.toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('fails after one refresh attempt when the refresh cookie is invalid', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(response({
      data: null,
      errors: [{ message: 'Authentication required', extensions: { code: 'UNAUTHENTICATED' } }],
    }));
    vi.mocked(refreshAuthenticatedSession).mockRejectedValue({ response: { status: 401 } });

    await expect(graphqlRequest('query { readiness }', {}, 42)).rejects.toMatchObject({
      name: 'GraphqlRequestError',
      code: 'UNAUTHENTICATED',
      status: 401,
    } satisfies Partial<GraphqlRequestError>);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(refreshAuthenticatedSession).toHaveBeenCalledTimes(1);
  });

  it('fetches and sends CSRF proof for mutations', async () => {
    vi.mocked(fetch).mockResolvedValue(response({ data: { deleted: true } }));

    await expect(graphqlMutationRequest('mutation { deleted }', {}, 42))
      .resolves.toEqual({ deleted: true });

    expect(fetchCsrfToken).toHaveBeenCalledTimes(1);
    const [, init] = vi.mocked(fetch).mock.calls[0];
    expect(init?.headers).toMatchObject({
      'x-csrf-token': 'csrf-test-token',
      'x-organization-id': '42',
    });
  });

  it('does not attempt session refresh for public authentication failures', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(response({
      data: null,
      errors: [{
        message: 'Email not verified',
        extensions: { code: 'UNAUTHENTICATED', reason: 'EMAIL_NOT_VERIFIED' },
      }],
    }));

    await expect(graphqlPublicRequest('mutation { login }', {})).rejects.toMatchObject({
      name: 'GraphqlRequestError',
      code: 'UNAUTHENTICATED',
      reason: 'EMAIL_NOT_VERIFIED',
    });
    expect(refreshAuthenticatedSession).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('retains every validation message for bounded capability negotiation', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(response({
      errors: [
        { message: 'Cannot query field "newField" on type "Query".' },
        { message: 'Unknown argument "newArgument" on field "Query.items".' },
      ],
    }, 400));

    await expect(graphqlRequest('query { items { id } }', {}, 42)).rejects.toMatchObject({
      message: 'Cannot query field "newField" on type "Query".',
      messages: [
        'Cannot query field "newField" on type "Query".',
        'Unknown argument "newArgument" on field "Query.items".',
      ],
    });
  });
});
