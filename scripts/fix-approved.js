// Re-reads the titles of approved battles with the current parser and repairs the ones it now reads better:
// a name with junk glued on ("Poison13 @ Isabuhay 2019 Semi-Finals") becomes the clean name ("Poison13").
// Only fixes names where the new reading is the old one with an ending cut off, so names you corrected
// by hand are never overwritten. Emcee profiles left with no battles (the junk ones) are removed.
// Prints what it would do first; add --yes to apply.
import { pool, query } from '../src/db.js';
import { parseTitle, normalizeAlias } from '../src/parser.js';
import { tx, unapproveVideo, approveVideo } from '../server/services.js';

const apply = process.argv.includes('--yes');

/**
 * True when every changed name is the old name with an ending cut off at a word boundary:
 * "Poison13 @ Isabuhay 2019" → "Poison13" counts, "Alpha" → "A" doesn't.
 */
function isTrimOnly(oldSides, newSides) {
  if (oldSides.length !== newSides.length) return false;
  let changed = false;
  for (let i = 0; i < oldSides.length; i++) {
    if (oldSides[i].length !== newSides[i].length) return false;
    for (let j = 0; j < oldSides[i].length; j++) {
      const before = String(oldSides[i][j]).trim().toLowerCase();
      const after = String(newSides[i][j]).trim().toLowerCase();
      if (normalizeAlias(before) === normalizeAlias(after)) continue;
      const next = before.charAt(after.length);
      if (!after || !before.startsWith(after) || /[\p{L}\p{N}]/u.test(next)) return false;
      changed = true;
    }
  }
  return changed;
}

try {
  const { rows } = await query(
    `SELECT v.id, v.title, s.title_pattern,
            (SELECT array_agg(names ORDER BY side) FROM (
               SELECT bp.side, string_agg(e.display_name, ' & ' ORDER BY e.display_name) AS names
               FROM battles b JOIN battle_participants bp ON bp.battle_id = b.id JOIN emcees e ON e.id = bp.emcee_id
               WHERE b.video_id = v.id GROUP BY bp.side) x) AS current
     FROM videos v LEFT JOIN sources s ON s.id = v.source_id
     WHERE v.parse_status = 'approved'`,
  );
  // Compare against the names the video was approved with (what the title said), not renamed profiles.
  const approvedWith = new Map((await query(
    `SELECT id, parsed_json FROM videos WHERE parse_status = 'approved'`,
  )).rows.map((r) => [r.id, (r.parsed_json?.sides ?? []).map((side) => side.map((p) => p.name))]));

  const fixes = [];
  for (const v of rows) {
    const r = parseTitle(v.title, v.title_pattern);
    if (r?.status !== 'parsed') continue;
    const before = approvedWith.get(v.id) ?? [];
    if (isTrimOnly(before, r.sides)) fixes.push({ ...v, before, after: r.sides });
  }

  if (!fixes.length) {
    console.log('No approved battles need fixing.');
  } else {
    for (const f of fixes) {
      console.log(`  ${f.title}`);
      console.log(`    ${f.before.map((s) => s.join(' & ')).join(' vs ')}  →  ${f.after.map((s) => s.join(' & ')).join(' vs ')}`);
    }
    if (!apply) {
      console.log(`\n${fixes.length} battles would be fixed. Run again with --yes to fix them:`);
      console.log('  npm run fix-approved -- --yes');
    } else {
      let done = 0;
      for (const f of fixes) {
        try {
          await tx(async (c) => {
            await unapproveVideo(c, f.id);
            await approveVideo(c, f.id, { sides: f.after });
          });
          done++;
        } catch (err) {
          console.error(`  Skipped "${f.title}": ${err.message}`);
        }
      }
      console.log(`\nFixed ${done} of ${fixes.length}. Each change is in admin → Activity.`);
    }
  }
} finally {
  await pool.end();
}
