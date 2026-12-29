// Finds YouTube videos for tracks that have none, within the daily search budget
// (YT_MATCH_DAILY_UNITS, default 3000 units ≈ 29 searches a day). Run by the hourly job.
import 'dotenv/config';
import { pool } from '../src/db.js';
import { matchTracks } from '../src/ytmatch.js';

const limit = Number(process.argv[2]) || 12;
const r = await matchTracks({ limit, log: (line) => console.log(line) });
console.log(`YouTube matching: checked ${r.checked}, found ${r.found}${r.stopped ? ` (${r.stopped})` : ''}. ${r.budgetLeft} units left today.`);
await pool.end();
