async function runOperationsMigration(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS operations_health (
      name TEXT PRIMARY KEY,
      outcome TEXT NOT NULL,
      checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      incident_id TEXT NOT NULL,
      notified_at TIMESTAMPTZ,
      last_attempt_at TIMESTAMPTZ
    );
    CREATE TABLE IF NOT EXISTS worker_heartbeats (
      owner TEXT PRIMARY KEY,
      attempted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      completed_at TIMESTAMPTZ,
      failed_at TIMESTAMPTZ,
      interval_ms INT NOT NULL
    );
  `);
}

module.exports = { runOperationsMigration };
