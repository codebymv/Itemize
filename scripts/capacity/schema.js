'use strict';

/**
 * Builds the application schema in the disposable cluster with the same
 * initializer the test database uses (db/scripts/initialize-test-database.js).
 * It runs as its own process so the migration modules and their logging stay
 * out of the harness. The connection arrives in CAPACITY_DATABASE.
 */
const { Pool } = require('pg');

async function main() {
  const connection = JSON.parse(process.env.CAPACITY_DATABASE);
  delete process.env.CAPACITY_DATABASE;
  const pool = new Pool({ ...connection, ssl: false, max: 5 });
  try {
    const { initializeDatabase } = require('../../db/src/db');
    const { verifySchema } = require('../../db/src/utils/schemaContract');
    if (!await initializeDatabase(pool)) throw new Error('The schema initializer reported failure');
    const result = await verifySchema(pool);
    process.stdout.write(
      `Schema ready: ${result.verifiedTableCount} tables and ${result.verifiedMigrationCount} migration markers verified\n`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  process.stderr.write(`Schema initialization failed: ${error.message}\n`);
  process.exitCode = 1;
});
