import * as m001 from './migrations/001_initial.js';
import * as m002 from './migrations/002_security_integrity_tables.js';
import * as m003 from './migrations/003_backfill_links_and_ledger.js';

const MIGRATIONS = [m001, m002, m003];

export async function runMigrations({ dbRun, dbAll, dbGet }) {
  await dbRun(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY,
      appliedAt TEXT NOT NULL
    );
  `);

  const appliedRows = await dbAll('SELECT name FROM schema_migrations');
  const applied = new Set(appliedRows.map((r) => r.name));

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.name)) continue;
    await migration.up({ dbRun, dbAll, dbGet });
    await dbRun(
      'INSERT INTO schema_migrations (name, appliedAt) VALUES (?, ?)',
      [migration.name, new Date().toISOString()]
    );
  }
}
