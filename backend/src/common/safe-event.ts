import type { ErrorEvent } from '@sentry/node';
import { healthLabels } from '../admin-operations/operations-monitor.service';

const labels = new Set(['Operations monitor unavailable', 'Operator notification unavailable']);
for (const label of Object.values(healthLabels)) {
  for (const outcome of ['rejected','transient','missing','stale','failed','expiring','expired','quota']) {
    labels.add('Operator check: ' + label + ' ' + outcome);
  }
}

function incident(message = '') {
  if (labels.has(message)) return message;
  if (message.startsWith('Card payment held for review: ')) return 'Card payment held for review';
  return 'API error';
}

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
    message: incident(event.message),
    exception: last ? { values: [{ type, value: 'Details withheld', stacktrace: { frames } }] } : undefined,
  };
}
