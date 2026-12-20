import type { ErrorEvent } from '@sentry/react';

// Rebuild events from a narrow field list. Breadcrumbs, URLs, request bodies,
// exception text, SDK context, references and custom fields can all carry private data.
export function safeEvent(event: ErrorEvent): ErrorEvent {
  const last = event.exception?.values?.at(-1);
  const type = ['TypeError', 'RangeError', 'ReferenceError', 'SyntaxError', 'GraphQLError']
    .find(name => name === last?.type) ?? 'Error';
  const frames = (last?.stacktrace?.frames ?? []).slice(-8).map(frame => ({
    filename: 'application',
    lineno: Number.isSafeInteger(frame.lineno) ? frame.lineno : undefined,
    colno: Number.isSafeInteger(frame.colno) ? frame.colno : undefined,
  }));
  return {
    type: undefined,
    event_id: /^[a-f0-9]{32}$/i.test(event.event_id ?? '') ? event.event_id : undefined,
    timestamp: Number.isFinite(event.timestamp) ? event.timestamp : undefined,
    level: event.level === 'warning' ? 'warning' : event.level === 'fatal' ? 'fatal' : 'error',
    environment: ['production', 'development', 'test', 'staging'].find(name => name === event.environment),
    message: 'Web error',
    exception: last ? { values: [{ type, value: 'Details withheld', stacktrace: { frames } }] } : undefined,
  };
}
