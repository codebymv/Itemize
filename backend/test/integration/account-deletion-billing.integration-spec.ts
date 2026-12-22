import { Pool } from 'pg';
import { AccountDeletionRepository } from '../../src/auth/account-deletion.repository';

describe('Account deletion and billing', () => {
  let pool: Pool;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let dbHelper: any;

  beforeAll(async () => {
    if (!process.env.TEST_DATABASE_URL) throw new Error('TEST_DATABASE_URL is required');
    /* eslint-disable-next-line @typescript-eslint/no-var-requires */
    const TestDbHelper = require('../../../db/test-support/test-db-helper');
    dbHelper = new TestDbHelper();
    await dbHelper.setup();
    pool = dbHelper.pool;
  });
  afterAll(async () => { await dbHelper?.teardown(); });

  it('lets someone on a free trial leave, and asks a subscriber to cancel first', async () => {
    const owner = await dbHelper.seedUser(`deletion-${Date.now()}-${Math.random()}@test.itemize`, 'Deletion owner');
    const reasons = async (status: string, subscription: string | null) => {
      await pool.query(
        `UPDATE organizations SET plan='starter', subscription_status=$2, stripe_subscription_id=$3,
           trial_ends_at=NOW() + INTERVAL '5 days' WHERE id=$1`, [owner.org.id, status, subscription]);
      const preflight = await new AccountDeletionRepository(pool).preflight(owner.user.id);
      return preflight?.blockers.map((blocker) => blocker.reason);
    };
    expect(await reasons('trialing', null)).toEqual([]);
    expect(await reasons('active', 'sub_unit')).toEqual(['ACTIVE_SUBSCRIPTION']);
    expect(await reasons('past_due', 'sub_unit')).toEqual(['ACTIVE_SUBSCRIPTION']);
    expect(await reasons('canceled', null)).toEqual([]);
  });
});
