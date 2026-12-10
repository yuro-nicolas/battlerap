// Takes YouTube Shorts (3 minutes or less, or tagged #shorts) out of the archive.
// 1. Measures videos that have no length stored yet (about 1 YouTube quota unit per 50 videos).
// 2. Lists the Shorts that are approved or waiting for review.
// 3. With --yes: removes their battles from the site and files them under "Not battles".
//    Emcee profiles left with no battles are removed too.
import { pool, query } from '../src/db.js';
import { getVideos } from '../src/youtube.js';
import { isShort } from '../src/parser.js';
import { tx, unapproveVideo, setVideoStatus } from '../server/services.js';

const apply = process.argv.includes('--yes');
try {
  const { rows: unmeasured } = await query('SELECT youtube_video_id FROM videos WHERE duration_seconds IS NULL');
  if (unmeasured.length) {
    console.log(`Measuring ${unmeasured.length} videos…`);
    for (let i = 0; i < unmeasured.length; i += 500) {
      const batch = await getVideos(unmeasured.slice(i, i + 500).map((r) => r.youtube_video_id));
      await query(
        `UPDATE videos v SET duration_seconds = r.d
         FROM jsonb_to_recordset($1::jsonb) AS r(id text, d int) WHERE v.youtube_video_id = r.id`,
        [JSON.stringify(batch.filter((v) => v.durationSeconds != null).map((v) => ({ id: v.youtubeVideoId, d: v.durationSeconds })))],
      );
    }
  }

  const { rows } = await query(
    `SELECT id, title, parse_status, duration_seconds FROM videos
     WHERE parse_status IN ('approved', 'parsed', 'needs_review') ORDER BY published_at`,
  );
  const shorts = rows.filter((v) => isShort({ durationSeconds: v.duration_seconds, title: v.title }));
  const live = shorts.filter((v) => v.parse_status === 'approved');
  const waiting = shorts.length - live.length;

  if (!shorts.length) {
    console.log('No Shorts on the site or in the review queue.');
  } else {
    for (const v of live) console.log(`  [on the site] ${v.title} (${v.duration_seconds ?? '?'}s)`);
    if (waiting) console.log(`  …plus ${waiting} Shorts waiting in the review queue`);
    if (!apply) {
      console.log(`\n${live.length} Shorts would be taken off the site and ${waiting} moved out of the queue. Run again with --yes:`);
      console.log('  npm run remove-shorts -- --yes');
    } else {
      for (const v of shorts) {
        await tx(async (c) => {
          if (v.parse_status === 'approved') await unapproveVideo(c, v.id);
          await setVideoStatus(c, v.id, 'not_battle');
        });
      }
      console.log(`\nDone: ${live.length} taken off the site, ${waiting} moved out of the queue. They're under "Not battles".`);
    }
  }
} finally {
  await pool.end();
}
