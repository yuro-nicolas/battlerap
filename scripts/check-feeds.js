// Checks every channel's upload feed now and adds anything new (no API quota for the check itself).
import 'dotenv/config';
import { pool } from '../src/db.js';
import { checkFeeds } from '../src/feeds.js';

const r = await checkFeeds({ log: (line) => console.log(line) });
console.log(`Feeds: ${r.channels} channels checked, ${r.newVideos} new, ${r.approved} live${r.failed ? `, ${r.failed} failed` : ''}.`);
await pool.end();
