import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { pool } from './config/database.js';
export async function migrate(db) {
  const client = await db.connect();
  try {
    await client.query('SELECT pg_advisory_lock(827194)');
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
    const directory = new URL('../database/migrations/', import.meta.url);
    for (const name of (await readdir(directory)).filter(n => n.endsWith('.sql')).sort()) {
      const original = await readFile(new URL(name, directory), 'utf8');
      const checksum = createHash('sha256').update(original.replace(/\r\n/g, '\n')).digest('hex');
      const old = await client.query('SELECT checksum FROM schema_migrations WHERE name=$1', [name]);
      if (old.rowCount) {
        if (old.rows[0].checksum !== checksum) throw new Error(`Applied migration changed: ${name}. Restore it; add a new migration instead.`);
        continue;
      }
      const sql = original.replace(/^\s*BEGIN\s*;/i, '').replace(/COMMIT\s*;\s*$/i, '');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations(name,checksum) VALUES($1,$2)', [name, checksum]);
        await client.query('COMMIT');
        console.log(`Applied ${name}`);
      } catch (error) { await client.query('ROLLBACK'); throw error; }
    }
  } finally {
    try { await client.query('SELECT pg_advisory_unlock(827194)'); }
    finally { client.release(); }
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { await migrate(pool); console.log('Database is up to date.'); }
  catch (e) { console.error('Migration failed:', e.message); process.exitCode = 1; }
  finally { await pool.end(); }
}
