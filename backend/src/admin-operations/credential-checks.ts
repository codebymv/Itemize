import { GetCallerIdentityCommand, STSClient } from '@aws-sdk/client-sts';
import { HeadObjectCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';

export type Outcome = 'ok' | 'rejected' | 'transient' | 'missing' | 'stale' | 'failed' | 'expiring' | 'expired' | 'quota';
type Probe = () => Promise<Outcome>;

export function expiryOutcome(value: string, now = new Date()): Outcome {
  const date = new Date(value + 'T00:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0,10) !== value) return 'failed';
  const remaining = date.getTime() - now.getTime();
  return remaining <= 0 ? 'expired' : remaining <= 7*86400000 ? 'expiring' : 'ok';
}

export async function openAiFailure(response: Response): Promise<Outcome> {
  if ([401,403].includes(response.status)) return 'rejected';
  if (![400,402,429].includes(response.status)) return 'transient';
  try {
    const body = await response.json() as {error?: {code?: string; type?: string; message?: string}};
    const reason = [body.error?.code,body.error?.type,body.error?.message].join(' ');
    if (response.status === 402 || /insufficient_quota|billing[_ ]hard[_ ]limit|budget|usage[_ ]limit|billing[_ ]limit/i.test(reason)) return 'quota';
  } catch { /* Do not retain upstream responses. */ }
  return response.status === 402 ? 'quota' : 'transient';
}

const request = (url: string, headers: Record<string, string>): Probe => async () => {
  try {
    const result = await fetch(url, { method: 'GET', headers, redirect: 'error', signal: AbortSignal.timeout(8_000) });
    if (!result.ok && url.startsWith('https://api.openai.com/')) return openAiFailure(result);
    await result.body?.cancel();
    return result.ok ? 'ok' : [401, 403].includes(result.status) ? 'rejected' : 'transient';
  } catch { return 'transient'; }
};

const aws = () => ({
  region: process.env.AWS_REGION || 'us-east-1',
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID || '',
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || '',
    sessionToken: process.env.AWS_SESSION_TOKEN || undefined,
  },
  maxAttempts: 1, ignoreConfiguredEndpointUrls: true,
});

export function credentialChecks(): Record<string, Probe> {
  const probes: Record<string, Probe> = {};
  const bearer = (value: string) => ({ Authorization: 'Bearer ' + value.trim() });
  const openai = process.env.OPENAI_API_KEY;
  const gemini = process.env.GEMINI_API_KEY;
  const stripe = process.env.STRIPE_SECRET_KEY;
  const resend = process.env.RESEND_API_KEY;
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  if (openai) probes.openai = request('https://api.openai.com/v1/models', bearer(openai));
  if (gemini) probes.gemini = request('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', { 'x-goog-api-key': gemini.trim() });
  if (stripe) probes.stripe = request('https://api.stripe.com/v1/account', bearer(stripe));
  if (resend) probes.resend = request('https://api.resend.com/domains', bearer(resend));
  if (sid || token) {
    probes.twilio = sid && token && /^AC[a-f\d]{32}$/i.test(sid)
      ? request('https://api.twilio.com/2010-04-01/Accounts/' + sid + '.json',
        { Authorization: 'Basic ' + Buffer.from(sid + ':' + token).toString('base64') })
      : async () => 'missing';
  }
  if (process.env.AWS_ACCESS_KEY_ID || process.env.AWS_SECRET_ACCESS_KEY) {
    probes.s3 = async () => {
      if (!process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY) return 'missing';
      const sts = new STSClient(aws());
      try {
        await sts.send(new GetCallerIdentityCommand({}), { abortSignal: AbortSignal.timeout(8_000) });
        return 'ok';
      } catch (error) {
        return (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 403 ? 'rejected' : 'transient';
      } finally { sts.destroy(); }
    };
  }
  return probes;
}

// At 05:32 UTC today's 04:17 archive becomes mandatory. Before that,
// yesterday's successful job remains valid. Use S3 time, never a key date alone.
export function archiveWindow(now: Date): Date {
  const cutoff = new Date(now);
  cutoff.setUTCHours(5, 32, 0, 0);
  if (now < cutoff) cutoff.setUTCDate(cutoff.getUTCDate() - 1);
  cutoff.setUTCHours(4, 17, 0, 0);
  return cutoff;
}

export async function archiveCheck(now: Date): Promise<Outcome> {
  const Bucket = process.env.AWS_S3_BUCKET;
  const Prefix = process.env.BACKUP_PREFIX ?? 'db-backups/';
  if (!Bucket || !/^(?:[a-zA-Z0-9_-]+\/)+$/.test(Prefix) ||
      !process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY) return 'missing';
  const start = archiveWindow(now);
  const s3 = new S3Client(aws());
  const abortSignal = AbortSignal.timeout(20_000);
  try {
    let continuation: string | undefined;
    let newest: { key: string; modified: Date } | undefined;
    do {
      const page = await s3.send(new ListObjectsV2Command({
        Bucket, Prefix, StartAfter: Prefix + start.toISOString().slice(0, 10), ContinuationToken: continuation,
      }), { abortSignal });
      for (const obj of page.Contents || []) {
        if (!obj.Key?.startsWith(Prefix) || !obj.Size || !obj.LastModified || obj.LastModified < start || obj.LastModified > now) continue;
        if (!/^\d{4}-\d\d-\d\d-[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}\.tar\.cms$/.test(obj.Key.slice(Prefix.length))) continue;
        if (!newest || obj.LastModified > newest.modified) newest = { key: obj.Key, modified: obj.LastModified };
      }
      continuation = page.NextContinuationToken;
    } while (continuation);
    if (!newest) return 'stale';
    const head = await s3.send(new HeadObjectCommand({ Bucket, Key: newest.key, ChecksumMode: 'ENABLED' }), { abortSignal });
    return head.ContentLength && head.LastModified?.getTime() === newest.modified.getTime() &&
      /^[A-Za-z0-9+/]{43}=$/.test(head.ChecksumSHA256 || '') ? 'ok' : 'failed';
  } catch { return 'transient'; } finally { s3.destroy(); }
}
