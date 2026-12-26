import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const answer = (payload: unknown, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => payload,
}) as Response;
const csrf = () => answer({ data: { csrfToken: { token: 'csrf' } } });
const refused = () => answer({ data: null, errors: [{ message: 'Invalid or expired refresh token', extensions: { code: 'UNAUTHENTICATED' } }] });

describe('refreshing the session', () => {
  const expired = vi.fn();
  let refresh: typeof import('./api').refreshAuthenticatedSession;

  beforeEach(async () => {
    vi.resetModules();
    expired.mockClear();
    vi.stubGlobal('fetch', vi.fn());
    window.addEventListener('auth:session-expired', expired);
    ({ refreshAuthenticatedSession: refresh } = await import('./api'));
  });

  afterEach(() => {
    window.removeEventListener('auth:session-expired', expired);
    vi.unstubAllGlobals();
  });

  it.each([
    ['there is no signal', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['the answer takes too long', () => Promise.reject(new DOMException('signal timed out', 'TimeoutError'))],
    ['the server is down', () => Promise.resolve(answer({ errors: [{ message: 'Bad gateway' }] }, 502))],
    ['the answer is not from Itemize', () => Promise.resolve({ ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token <'); } } as unknown as Response)],
  ])('keeps the user signed in when %s', async (_name, reply) => {
    vi.mocked(fetch).mockResolvedValueOnce(csrf()).mockImplementationOnce(reply);
    await expect(refresh('https://api.test')).rejects.toThrow();
    expect(expired).not.toHaveBeenCalled();
  });

  it('keeps the user signed in when the signal is already gone for the first step', async () => {
    vi.mocked(fetch).mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(refresh('https://api.test')).rejects.toThrow();
    expect(expired).not.toHaveBeenCalled();
  });

  it('still works after any number of tries without a signal', async () => {
    vi.mocked(fetch).mockRejectedValue(new TypeError('Failed to fetch'));
    for (let attempt = 0; attempt < 5; attempt += 1) await expect(refresh('https://api.test')).rejects.toThrow();
    expect(expired).not.toHaveBeenCalled();

    vi.mocked(fetch).mockReset();
    vi.mocked(fetch).mockResolvedValueOnce(csrf()).mockResolvedValueOnce(answer({ data: { refreshSession: { success: true } } }));
    await expect(refresh('https://api.test')).resolves.toBeUndefined();
  });

  it('ends the session when the server refuses it', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(csrf()).mockResolvedValueOnce(refused());
    await expect(refresh('https://api.test')).rejects.toThrow('Invalid or expired refresh token');
    expect(expired).toHaveBeenCalledTimes(1);
  });
});
