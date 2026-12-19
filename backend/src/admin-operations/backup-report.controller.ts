import { Controller, ForbiddenException, Headers, HttpCode, Param, Post } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { HttpProviderWebhookScoped } from '../common/metadata';
import { OperationsMonitor } from './operations-monitor.service';

export function verifyBackupReport(time: string, signature: string, result: string) {
  const key = process.env.BACKUP_REPORT_TOKEN;
  if (!key || key.length < 32 || !/^\d{13}$/.test(time) || Math.abs(Date.now()-Number(time))>300_000 ||
      !/^[a-f0-9]{64}$/.test(signature) || !['ok','fail'].includes(result)) return false;
  const expected = createHmac('sha256', key).update(time + ':' + result).digest();
  return timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}

@Controller('api/operations')
@HttpProviderWebhookScoped()
export class BackupReportController {
  constructor(private readonly monitor: OperationsMonitor) {}

  @Post(['backup','backup/:failure'])
  @HttpCode(204)
  async result(@Headers('x-backup-time') time: string, @Headers('x-backup-signature') sig: string,
    @Param('failure') failure?: string) {
    const result = failure || 'ok';
    if (process.env.OPERATIONS_MONITOR_ENABLED !== 'true' || process.env.BACKUP_MONITOR_ENABLED !== 'true' ||
        !verifyBackupReport(time, sig, result)) throw new ForbiddenException();
    await this.monitor.record('backup', result === 'ok' ? 'ok' : 'failed');
    await this.monitor.flush();
  }
}
