// Writes transcripts for battles that have none, and settles fans' line fixes.
// Usage: npm run transcribe [how many battles], or BATTLE_ID=1354 npm run transcribe for one battle
import 'dotenv/config';
import { pool } from '../src/db.js';
import { judgeFixes, markEndings, transcribeBattles } from '../src/transcribe.js';
import { analyzeTranscripts, findMentions, readEvents } from '../src/facts.js';
import { acceptSubmission } from '../server/submissions.js';

if (!process.env.GEMINI_API_KEY) {
  console.error('GEMINI_API_KEY is not set. Get a free key at https://aistudio.google.com/apikey');
  process.exit(1);
}
const log = (line) => console.log(line);
try {
  const only = Number(/(\d+)\/?$/.exec((process.env.BATTLE_ID ?? '').trim())?.[1]) || null; // an id or the page's address
  if (!only) {
    const f = await judgeFixes({ accept: acceptSubmission, log });
    console.log(`Fan fixes: ${f.applied} applied, ${f.left} left in the Inbox.`);
  }
  await markEndings({ log });
  // Winner, summary and name-drops, right after each transcript.
  const facts = async () => {
    try { await analyzeTranscripts({ log }); await findMentions({ log }); } catch (err) {
      if (!err.quota) throw err;
      log(`  the rest waits for the next run: ${err.message}`);
    }
  };
  await facts();
  const minutes = Number(process.env.TRANSCRIBE_RUN_MINUTES ?? 20);
  const r = await transcribeBattles({ until: Date.now() + minutes * 60_000, limit: Number(process.argv[2]) || 50, only, log, after: facts });
  console.log(`Transcripts: ${r.done} published, ${r.held} held back (${r.stopped ?? 'reached the limit'}).`);
  if (!only) try { console.log(`Events: ${await readEvents({ log })} added.`); } catch (err) {
    if (!err.quota) throw err;
    console.log('Events wait for the next run: Gemini is busy.');
  }
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
