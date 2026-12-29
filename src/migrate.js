import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pool } from './db.js';

const BUSY = ['55P03', '40P01']; // couldn't get a lock in time, or a deadlock

/**
 * Applies db/schema.sql, but only when it changed since last time. Changing tables needs locks that
 * a busy background job can hold up, so it never waits long for one: it lets go and tries again.
 */
export async function migrate({ tries = 8 } = {}) {
  const sql = await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8');
  const hash = createHash('sha256').update(sql).digest('hex');
  const current = async (c) => {
    const { rows: [t] } = await c.query(`SELECT to_regclass('schema_state') AS t`);
    return t.t ? (await c.query('SELECT hash FROM schema_state')).rows[0]?.hash === hash : false;
  };
  for (let attempt = 1; ; attempt += 1) {
    const client = await pool.connect();
    try {
      if (await current(client)) return false;
      await client.query('BEGIN');
      await client.query(`SET LOCAL lock_timeout = '4s'`);
      await client.query('SELECT pg_advisory_xact_lock(7301)'); // one migration at a time
      if (!await current(client)) {
        await client.query(sql);
        await client.query('CREATE TABLE IF NOT EXISTS schema_state (id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1), hash TEXT NOT NULL)');
        await client.query('INSERT INTO schema_state (hash) VALUES ($1) ON CONFLICT (id) DO UPDATE SET hash = EXCLUDED.hash', [hash]);
      }
      await client.query('COMMIT');
      return true;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      if (!BUSY.includes(err.code) || attempt >= tries) throw err;
    } finally {
      client.release();
    }
    await new Promise((r) => { setTimeout(r, 2000); });
  }
}
