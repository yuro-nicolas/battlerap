// Keeps live updates subscribed: renews channels whose subscription ends within 3 days.
// Run by the hourly GitHub job; needs PUBLIC_URL (the site's address) and DATABASE_URL.
import 'dotenv/config';
import { pool } from '../src/db.js';
import { renewDue } from '../src/push.js';

const r = await renewDue();
console.log(r.skipped ? `Live updates: skipped (${r.skipped}). Set PUBLIC_URL to the site's address.` : `Live updates: renewed ${r.renewed}, stopped ${r.stopped}.`);
for (const e of r.errors ?? []) console.error(e);
await pool.end();
