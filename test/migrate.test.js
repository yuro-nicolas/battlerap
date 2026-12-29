// The schema update must never hang a deploy.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const DB = process.env.TEST_DATABASE_URL;
const skip = !DB && 'set TEST_DATABASE_URL to run';
let db;
after(async () => { await db?.pool.end(); });

test('applies once, skips when unchanged, and gives up on a held lock instead of hanging', { skip }, async () => {
  process.env.DATABASE_URL = DB;
  db = await import('../src/db.js');
  const { migrate } = await import('../src/migrate.js');
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  const both = await Promise.all([migrate(), migrate()]);
  assert.equal(both.length, 2, 'two at once both finish');
  assert.equal(await migrate(), false);

  const holder = await db.pool.connect();
  await holder.query('BEGIN');
  await holder.query('LOCK TABLE battles IN ACCESS SHARE MODE');
  assert.equal(await migrate(), false, 'an unchanged schema needs no locks');
  await db.query(`UPDATE schema_state SET hash = 'old'`);
  const started = Date.now();
  await assert.rejects(migrate({ tries: 1 }), { code: '55P03' });
  assert.ok(Date.now() - started < 8000);
  setTimeout(() => holder.query('COMMIT').then(() => holder.release()), 3000);
  assert.equal(await migrate(), true, 'goes through once the lock is free');
});

test('a dropped idle connection doesn’t crash the server', { skip }, async () => {
  const { rows: [{ pid }] } = await db.query('SELECT pg_backend_pid() AS pid');
  const other = new (await import('pg')).default.Client({ connectionString: DB });
  await other.connect();
  await other.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE pid <> pg_backend_pid() AND datname = current_database()');
  await other.end();
  await new Promise((r) => { setTimeout(r, 300); });
  assert.notEqual((await db.query('SELECT pg_backend_pid() AS pid')).rows[0].pid, pid);
});
