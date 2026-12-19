/**
 * Product boundary.
 *
 * Every organization present when this runs is marked as predating the policy
 * and keeps what it could do. The column default then flips, so an
 * organization created afterwards starts with the configured launch set.
 * Adding a column with a constant default does not rewrite the table.
 */
async function runLaunchMigration(pool) {
  await pool.query(`
    ALTER TABLE organizations ADD COLUMN IF NOT EXISTS launch_legacy BOOLEAN NOT NULL DEFAULT true;
    ALTER TABLE organizations ALTER COLUMN launch_legacy SET DEFAULT false;

    CREATE TABLE IF NOT EXISTS launch_enrollments (
      organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      capability TEXT NOT NULL,
      enabled BOOLEAN NOT NULL DEFAULT false,
      expires_at TIMESTAMPTZ,
      reason TEXT NOT NULL DEFAULT '',
      updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (organization_id, capability)
    );

    CREATE TABLE IF NOT EXISTS launch_enrollment_audit (
      id BIGSERIAL PRIMARY KEY,
      organization_id INTEGER NOT NULL,
      capability TEXT NOT NULL,
      enabled BOOLEAN NOT NULL,
      expires_at TIMESTAMPTZ,
      reason TEXT NOT NULL,
      actor_user_id INTEGER,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_launch_enrollment_audit_organization
      ON launch_enrollment_audit (organization_id, created_at DESC);
  `);
}

module.exports = { runLaunchMigration };
