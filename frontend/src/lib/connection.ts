/**
 * The server gave no usable answer: no signal, a timeout, or a server that is
 * down. This says nothing about the session, so it must never sign anybody out.
 */
export class NoAnswerError extends Error {
  constructor(cause?: unknown) {
    super('No answer from the server', { cause });
    this.name = 'NoAnswerError';
  }
}

/** Asks this site for its first page. A stored copy does not count as an answer. */
export async function siteAnswers(): Promise<boolean> {
  try {
    const response = await fetch('/', { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(5_000) });
    return response.ok;
  } catch {
    return false;
  }
}
