const fs = require('fs');
const path = require('path');

const sourceRoot = path.resolve(__dirname, '..');

function migrationSourceFiles() {
  return fs.readdirSync(sourceRoot)
    .filter(name => name === 'db.js' || /^db.*_migrations\.js$/.test(name))
    .map(name => path.join(sourceRoot, name));
}

function discoverExpectedTables() {
  const tables = new Set(['_migrations']);
  const pattern = /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+(?:public\.)?([A-Za-z_][A-Za-z0-9_]*)/gi;

  for (const file of migrationSourceFiles()) {
    const contents = fs.readFileSync(file, 'utf8');
    let match;
    while ((match = pattern.exec(contents))) tables.add(match[1].toLowerCase());
  }

  return [...tables].sort();
}

function discoverExpectedMigrationMarkers() {
  const contents = fs.readFileSync(path.join(sourceRoot, 'db.js'), 'utf8');
  const markers = new Set();
  const pattern = /runMigrationOnce\(\s*pool\s*,\s*['"]([^'"]+)['"]/g;
  let match;
  while ((match = pattern.exec(contents))) markers.add(match[1]);
  return [...markers].sort();
}

async function verifySchema(pool) {
  const expectedTables = discoverExpectedTables();
  const tableResult = await pool.query(`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
  `);
  const actualTables = new Set(tableResult.rows.map(row => row.table_name.toLowerCase()));
  const missingTables = expectedTables.filter(table => !actualTables.has(table));

  if (missingTables.length) {
    throw new Error(`Schema is missing tables: ${missingTables.join(', ')}`);
  }

  const expectedMarkers = discoverExpectedMigrationMarkers();
  const markerResult = await pool.query('SELECT name FROM _migrations');
  const actualMarkers = new Set(markerResult.rows.map(row => row.name));
  const missingMarkers = expectedMarkers.filter(marker => !actualMarkers.has(marker));

  if (missingMarkers.length) {
    throw new Error(`Schema has incomplete migrations: ${missingMarkers.join(', ')}`);
  }

  // IF NOT EXISTS alone would accept a broken, partial or unrelated index.
  const required = {
    idx_deals_org_stage: ['organization_id', 'stage_id'],
    idx_deals_org_stage_created: ['organization_id', 'stage_id', 'created_at DESC'],
    idx_deals_pipeline_stage: ['pipeline_id', 'stage_id'],
  };
  const indexes = await pool.query(`
    SELECT c.relname AS name,
           ARRAY(SELECT pg_get_indexdef(i.indexrelid, n, true) ||
             CASE WHEN (i.indoption[n - 1] & 1) <> 0 THEN ' DESC' ELSE '' END
             FROM generate_series(1, i.indnkeyatts) AS n ORDER BY n) AS keys
      FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
      JOIN pg_am am ON c.relam = am.oid
     WHERE i.indrelid = 'public.deals'::regclass AND am.amname = 'btree'
       AND i.indisvalid AND i.indisready AND i.indpred IS NULL
       AND c.relname = ANY($1::text[])
  `, [Object.keys(required)]);
  for (const [name, keys] of Object.entries(required)) {
    const index = indexes.rows.find(row => row.name === name);
    if (!index || JSON.stringify(index.keys) !== JSON.stringify(keys)) {
      throw new Error(`Missing or incorrect deals index: ${name}`);
    }
  }

  return {
    tableCount: actualTables.size,
    verifiedTableCount: expectedTables.length,
    verifiedMigrationCount: expectedMarkers.length,
  };
}

module.exports = {
  discoverExpectedMigrationMarkers,
  discoverExpectedTables,
  verifySchema,
};
