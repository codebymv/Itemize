import { createHmac } from 'node:crypto';
import { expiryOutcome, archiveWindow, archiveCheck, credentialChecks } from './credential-checks';
import { OperationsMonitor } from './operations-monitor.service';
import { verifyBackupReport } from './backup-report.controller';
import { S3Client } from '@aws-sdk/client-s3';

describe('private health checks', () => {
  const original = process.env;
  beforeEach(() => { process.env = { NODE_ENV: 'test' }; });
  afterEach(() => { process.env = original; jest.restoreAllMocks(); });

  it('only reads metadata and classifies rejected credentials without parsing a response body', async () => {
    Object.assign(process.env, { OPENAI_API_KEY:'synthetic', GEMINI_API_KEY:'synthetic',
      TWILIO_ACCOUNT_SID:'AC'+'1'.repeat(32), TWILIO_AUTH_TOKEN:'synthetic', RESEND_API_KEY:'synthetic', STRIPE_SECRET_KEY:'synthetic' });
    const fetchMock = jest.spyOn(global,'fetch').mockImplementation(async () => new Response('', {status:401}));
    const checks = Object.values(credentialChecks());
    expect(checks).toHaveLength(5);
    for (const probe of checks) expect(await probe()).toBe('rejected');
    expect(fetchMock.mock.calls.every(([url,init]) => init?.method === 'GET' && !String(url).includes('synthetic') &&
      !String(url).match(/completions|responses|messages|emails|payments/))).toBe(true);
    fetchMock.mockResolvedValue(new Response('',{status:429}));
    expect(await checks[0]()).toBe('transient');
    fetchMock.mockRejectedValue(new Error('synthetic'));
    expect(await checks[0]()).toBe('transient');
  });
  it('warns at seven days and rejects invalid or expired calendar dates', () => {
    const now = new Date('2027-01-11T00:00:00Z');
    expect(expiryOutcome('2027-01-18', now)).toBe('expiring');
    expect(expiryOutcome('2027-01-19', now)).toBe('ok');
    expect(expiryOutcome('2027-01-11', now)).toBe('expired');
    expect(expiryOutcome('2027-02-30', now)).toBe('failed');
  });

  it('advances the UTC deadline at 05:32 including month boundaries', () => {
    expect(archiveWindow(new Date('2026-03-01T05:31:59Z')).toISOString()).toBe('2026-02-28T04:17:00.000Z');
    expect(archiveWindow(new Date('2026-03-01T05:32:00Z')).toISOString()).toBe('2026-03-01T04:17:00.000Z');
  });
  it('requires a current, nonempty checksummed object under the exact prefix', async () => {
    Object.assign(process.env, {AWS_ACCESS_KEY_ID:'test',AWS_SECRET_ACCESS_KEY:'test',AWS_S3_BUCKET:'bucket'});
    const now = new Date('2026-03-01T05:32:00Z');
    const item = {Key:'db-backups/2026-03-01-11111111-2222-3333-4444-555555555555.tar.cms',Size:1,LastModified:now};
    const send = jest.spyOn(S3Client.prototype,'send');
    send.mockImplementationOnce(async () => ({Contents:[{...item,Key:'other'},{...item,LastModified:new Date(0)}]}));
    expect(await archiveCheck(now)).toBe('stale');
    send.mockImplementationOnce(async () => ({Contents:[],NextContinuationToken:'next'}))
      .mockImplementationOnce(async () => ({Contents:[item]}))
      .mockImplementationOnce(async () => ({ContentLength:1,LastModified:now,ChecksumSHA256:'a'.repeat(43)+'='}));
    expect(await archiveCheck(now)).toBe('ok');
    send.mockImplementationOnce(async () => {throw new Error('private');});
    expect(await archiveCheck(now)).toBe('transient');
  });
  it('authenticates the exact outcome with bounded replay time', () => {
    process.env.BACKUP_REPORT_TOKEN = 'a'.repeat(32);
    const now = String(Date.now());
    const sign = (timestamp:string) => createHmac('sha256','a'.repeat(32)).update(timestamp+':fail').digest('hex');
    expect(verifyBackupReport(now,sign(now),'fail')).toBe(true);
    expect(verifyBackupReport(now,sign(now),'ok')).toBe(false);
    const past = String(Date.now()-600_000);
    expect(verifyBackupReport(past,sign(past),'fail')).toBe(false);
    expect(verifyBackupReport(now,'','fail')).toBe(false);
  });
  it('delivers only approved signal names through the private operator path', async () => {
    process.env.OPERATIONS_ALERT_EMAIL='operator@example.invalid';
    const query = jest.fn().mockResolvedValueOnce({rows:[
      {name:'backup',outcome:'failed',incident_id:'one'},{name:'archive',outcome:'stale',incident_id:'two'},
      {name:'INVOICE_EMAIL_RECOVERY_ENABLED',outcome:'stale',incident_id:'three'},
      {name:'unexpected value',outcome:'ok',incident_id:'three'}]});
    query.mockResolvedValue({ rowCount: 1 });
    const send = jest.fn().mockResolvedValue({kind:'sent',providerId:'provider-ops'});
    await new OperationsMonitor({query} as never,{send}).flush();
    expect(send).toHaveBeenCalledTimes(3);
    expect(send.mock.calls[2][0].html).toContain('invoice email recovery');
    expect(send.mock.calls[0][0].html).toContain('Backup execution');
    expect(send.mock.calls[1][0].idempotencyKey).toBe('health-two');
    expect(query.mock.calls[1][1]).toEqual(['provider-ops', 'operations']);
    expect(query.mock.calls[3][0]).toContain('notified_at=NOW()');
  });
});
