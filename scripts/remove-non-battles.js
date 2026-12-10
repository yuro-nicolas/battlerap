// Takes approved videos that are never battles (Sound Check, beatbox) off the site:
// removes their battle, then marks the video "not a battle". Emcees left with no battles are removed too.
// Prints what it would do first; add --yes to apply.
import { pool, query } from '../src/db.js';
import { isAlwaysExcluded } from '../src/parser.js';
import { tx, unapproveVideo, setVideoStatus } from '../server/services.js';

const apply = process.argv.includes('--yes');
try {
  const { rows } = await query(`SELECT id, title FROM videos WHERE parse_status = 'approved' ORDER BY published_at`);
  const hits = rows.filter((v) => isAlwaysExcluded(v.title));
  if (!hits.length) {
    console.log('No approved Sound Check or beatbox videos. Nothing to remove.');
  } else {
    for (const v of hits) console.log(`  ${v.title}`);
    if (!apply) {
      console.log(`\n${hits.length} approved videos would be taken off the site. Run again with --yes to remove them:`);
      console.log('  npm run remove-non-battles -- --yes');
    } else {
      for (const v of hits) {
        await tx(async (c) => {
          await unapproveVideo(c, v.id);
          await setVideoStatus(c, v.id, 'not_battle');
        });
      }
      console.log(`\nRemoved ${hits.length} from the site. They're under "Not battles" in the review queue, and each change is in Activity.`);
    }
  }
} finally {
  await pool.end();
}
