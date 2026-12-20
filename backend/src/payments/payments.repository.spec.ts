import type { Pool } from 'pg';
import type { NotificationsService } from '../notifications/notifications.service';
import { PaymentPeriod } from './payment.types';
import { PaymentsRepository } from './payments.repository';

describe('Payment period time zones', () => {
  afterEach(() => jest.restoreAllMocks());

  function fixture() {
    const zones = jest.fn(async () => ({ rows: [{ name: 'UTC' }] }));
    const query = jest.fn(async (text: string) => {
      if (text.includes('pg_timezone_names')) return zones();
      return { rows: [{ time_zone: 'UTC', start_at: null, end_at: new Date() }] };
    });
    const repo = new PaymentsRepository({ query } as unknown as Pool, {} as NotificationsService);
    return { zones, query, range: (id: number) => repo.periodRange(id, PaymentPeriod.ALL_TIME) };
  }

  it('shares one load across concurrent requests and refreshes names after an hour', async () => {
    const clock = jest.spyOn(Date, 'now').mockReturnValue(0);
    const { zones, query, range } = fixture();
    await Promise.all([range(1), range(2), range(3)]);
    clock.mockReturnValue(3_599_999);
    await range(1);
    expect(zones).toHaveBeenCalledTimes(1);
    clock.mockReturnValue(3_600_000);
    await Promise.all([range(1), range(2)]);
    expect(zones).toHaveBeenCalledTimes(2);
    expect(query).toHaveBeenCalledTimes(8);
  });

  it('retries a failed catalog read instead of retaining a rejected promise', async () => {
    const { zones, range } = fixture();
    zones.mockRejectedValueOnce(new Error('connection lost'));
    await expect(range(1)).rejects.toThrow('connection lost');
    await expect(range(1)).resolves.toMatchObject({ timeZone: 'UTC' });
    expect(zones).toHaveBeenCalledTimes(2);
  });
});
