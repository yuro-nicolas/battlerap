import { readFile } from 'node:fs/promises';
import { pool } from './db.js';

/** Applies db/schema.sql. Every statement is safe to repeat, so this runs on each start. */
export async function migrate() {
  const sql = await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8');
  await pool.query(sql);
}
