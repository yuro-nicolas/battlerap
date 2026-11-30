// Usage: npm run add-source -- <league-slug> <channel URL or @handle> [--pattern "<regex>"] [--test]
// --test prints how the parser reads the channel's latest 20 titles without saving anything.
import { pool, query } from '../src/db.js';
import { getChannel, listUploads, getVideos } from '../src/youtube.js';
import { parseTitle } from '../src/parser.js';

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  if (i === -1) return undefined;
  const value = args[i + 1];
  args.splice(i, value && !value.startsWith('--') ? 2 : 1);
  return value ?? true;
};
const pattern = flag('--pattern') ?? null;
const testOnly = flag('--test') !== undefined;
const [leagueSlug, channelInput] = args;

if (!leagueSlug || !channelInput) {
  console.error('Usage: npm run add-source -- <league-slug> <channel URL or @handle> [--pattern "<regex>"] [--test]');
  process.exit(1);
}

try {
  const { rows } = await query('SELECT id, name FROM leagues WHERE slug = lower($1)', [leagueSlug]);
  if (rows.length === 0) {
    const { rows: all } = await query('SELECT slug FROM leagues ORDER BY slug');
    throw new Error(all.length
      ? `No league "${leagueSlug}". Use one of: ${all.map((l) => l.slug).join(', ')}`
      : 'No leagues yet. Run npm run seed first.');
  }
  const league = rows[0];

  const channel = await getChannel(channelInput);
  if (!channel) throw new Error(`YouTube found no channel for "${channelInput}".`);
  console.log(`Channel: ${channel.title} (${channel.channelId})`);

  // Show how the latest 20 titles parse, so you can check the pattern first.
  const first = await listUploads(channel.uploadsPlaylistId, { maxPages: 1 }).next();
  const sample = await getVideos((first.value || []).slice(0, 20));
  let ok = 0;
  for (const v of sample) {
    const r = parseTitle(v.title, pattern);
    const shown = !r ? 'NEEDS REVIEW' : r.status === 'not_battle' ? 'not a battle' : r.sides.map((s) => s.join(' & ')).join('  vs  ');
    if (r?.status === 'parsed') ok++;
    console.log(`  ${v.title}\n    → ${shown}`);
  }
  console.log(`Parsed ${ok} of ${sample.length} recent titles.`);

  if (testOnly) {
    console.log('Test only: nothing saved.');
  } else {
    await query(
      `INSERT INTO sources (league_id, channel_id, channel_title, uploads_playlist_id, title_pattern)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (channel_id) DO UPDATE SET title_pattern = EXCLUDED.title_pattern, league_id = EXCLUDED.league_id`,
      [league.id, channel.channelId, channel.title, channel.uploadsPlaylistId, pattern],
    );
    console.log(`Saved as a source for ${league.name}. The next collector run will backfill it.`);
  }
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
