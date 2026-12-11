// Keeps live updates subscribed: renews channels whose subscription ends within 3 days.
// Run by the hourly GitHub job; needs PUBLIC_URL (the site's address) and DATABASE_URL.
import 'dotenv/config';
import { pool } from '../src/db.js';
import { renewDue } from '../src/push.js';

const r = await renewDue();
console.log(r.skipped ? `Live updates: skipped (${r.skipped}). Set PUBLIC_URL to the site's address.` : `Live updates: renewed ${r.renewed}, stopped ${r.stopped}.`);
for (const e of r.errors ?? []) console.error(e);

// Each channel's status, for the job log.
const { rows } = await pool.query(
  `SELECT coalesce(channel_title, channel_id) AS name, active, push_error,
          push_expires_at > now() AS live, to_char(push_expires_at AT TIME ZONE 'Asia/Manila', 'Mon DD HH24:MI') AS until,
          to_char(push_last_ping_at AT TIME ZONE 'Asia/Manila', 'Mon DD HH24:MI') AS last_ping,
          push_requested_at > now() - interval '1 hour' AS asked
   FROM sources ORDER BY id`);
for (const c of rows) {
  const state = !c.active ? 'paused' : c.push_error ? `problem: ${c.push_error}` : c.live ? `on until ${c.until} (Manila)${c.last_ping ? `, last message ${c.last_ping}` : ''}` : c.asked ? 'waiting for YouTube to confirm' : 'off';
  console.log(`  ${c.name}: ${state}`);
}
await pool.end();
