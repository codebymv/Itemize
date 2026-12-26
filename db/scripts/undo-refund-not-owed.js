/**
 * Puts back what the correction of refunded invoices changed. Run it only after the server
 * from before that rule is live again: node db/scripts/undo-refund-not-owed.js
 */
const { Pool } = require('pg');
const { undoRefundNotOwed } = require('../src/db_refund_not_owed_migrations');

const run = async () => {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const { restored, left } = await undoRefundNotOwed(pool);
    console.log(`Put back: ${restored.length} invoices (${restored.join(', ') || 'none'})`);
    console.log(`Changed since then, left alone: ${left.length} (${left.join(', ') || 'none'})`);
  } finally {
    await pool.end();
  }
};

run().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
