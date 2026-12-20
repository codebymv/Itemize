// These messages belong to the platform. They never identify a workspace or contact.
async function runSystemEmailMigration(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS system_email_receipts (
      provider_id VARCHAR(255) PRIMARY KEY,
      source TEXT NOT NULL CHECK (source IN ('auth', 'operations')),
      recorded_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
}

module.exports = { runSystemEmailMigration };
