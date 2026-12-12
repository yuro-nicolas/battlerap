// Checks every active source for new uploads and stages them in `videos`.
// Nothing here publishes anything: approved battles are created from the admin queue.
import { query } from './db.js';
import { listUploads, getVideos } from './youtube.js';
import { parseTitle, normalizeAlias, isShort } from './parser.js';
import { tx, bulkApproveVideos } from '../server/services.js';

// New videos whose emcee names were read go live without review, unless AUTO_APPROVE=false.
// Unreadable titles stay hidden in "Needs review"; non-battles stay hidden in "Not battles".
export const autoApproveOn = () => String(process.env.AUTO_APPROVE ?? 'true').toLowerCase() !== 'false';

const BACKFILL_PAGES = 100; // first run per channel: up to 5,000 videos, 100 quota units
const REGULAR_PAGES = 4; // later runs stop at the first known video anyway
const STATS_REFRESH_DAYS = 7;
const STATS_REFRESH_LIMIT = 500; // 10 quota units per run

async function knownIds(ids) {
  if (ids.length === 0) return new Set();
  const { rows } = await query('SELECT youtube_video_id FROM videos WHERE youtube_video_id = ANY($1)', [ids]);
  return new Set(rows.map((r) => r.youtube_video_id));
}

/** One query for every name on a page: returns Map(normalizedAlias -> emceeId). */
async function aliasMap(names) {
  const norms = [...new Set(names.map(normalizeAlias))];
  if (norms.length === 0) return new Map();
  const { rows } = await query(
    'SELECT normalized_alias, emcee_id FROM emcee_aliases WHERE normalized_alias = ANY($1)',
    [norms],
  );
  return new Map(rows.map((r) => [r.normalized_alias, r.emcee_id]));
}

/** Parses and stores up to 50 videos with 2 queries, instead of 2 per video. */
/** Reads each video's title into a row for the videos table. */
async function buildRecords(videos, source) {
  // Shorts are never battles, whatever the title says.
  const results = videos.map((v) => ({ v, r: isShort(v) ? { status: 'not_battle' } : parseTitle(v.title, source.title_pattern) }));
  const names = results.flatMap(({ r }) => (r?.status === 'parsed' ? r.sides.flat() : []));
  const aliases = await aliasMap(names);

  const records = results.map(({ v, r }) => {
    let parseStatus = 'needs_review';
    let parsed = null;
    if (r?.status === 'not_battle') parseStatus = 'not_battle';
    else if (r?.status === 'parsed') {
      parseStatus = 'parsed';
      const sides = r.sides.map((side) => side.map((name) => ({ name, emceeId: aliases.get(normalizeAlias(name)) ?? null })));
      const unknown = sides.flat().filter((p) => p.emceeId === null).map((p) => p.name);
      parsed = { format: r.format, sides, unknown };
    }
    return {
      youtube_video_id: v.youtubeVideoId, title: v.title, description: v.description,
      published_at: v.publishedAt, thumbnail_url: v.thumbnailUrl, view_count: v.viewCount, duration_seconds: v.durationSeconds,
      parse_status: parseStatus, parsed_json: parsed,
    };
  });
  return records;
}

async function savePage(videos, source) {
  const records = await buildRecords(videos, source);
  if (records.length) {
    await query(
      `INSERT INTO videos (youtube_video_id, source_id, title, description, published_at,
                           thumbnail_url, view_count, duration_seconds, stats_refreshed_at, parse_status, parsed_json)
       SELECT r.youtube_video_id, $2, r.title, r.description, r.published_at,
              r.thumbnail_url, r.view_count, r.duration_seconds, now(), r.parse_status, r.parsed_json
       FROM jsonb_to_recordset($1::jsonb) AS r(
         youtube_video_id text, title text, description text, published_at timestamptz,
         thumbnail_url text, view_count bigint, duration_seconds int, parse_status text, parsed_json jsonb)
       ON CONFLICT (youtube_video_id) DO NOTHING`,
      [JSON.stringify(records), source.id],
    );
    await recordViews(records.map((r) => r.youtube_video_id));
  }
  return records.filter((r) => r.parse_status === 'parsed').length;
}

export async function collectSource(source, { onProgress = () => {} } = {}) {
  // Until a channel has finished one full run, keep going past videos already saved,
  // so an interrupted first run picks up the older uploads it missed.
  const backfill = !source.last_checked_at;
  const maxPages = backfill ? BACKFILL_PAGES : REGULAR_PAGES;
  const { rows: [{ started }] } = await query('SELECT now() AS started');
  let newVideos = 0;
  let parsed = 0;

  for await (const pageIds of listUploads(source.uploads_playlist_id, { maxPages })) {
    const known = await knownIds(pageIds);
    const fresh = [];
    let hitKnown = false;
    for (const id of pageIds) {
      if (known.has(id)) {
        hitKnown = true;
        if (!backfill) break;
      } else {
        fresh.push(id);
      }
    }
    if (fresh.length) {
      parsed += await savePage(await getVideos(fresh), source);
      newVideos += fresh.length;
      onProgress({ source: source.channel_title, newVideos });
    }
    if (hitKnown && !backfill) break;
  }

  // Approve what this run read, 500 at a time.
  let approved = 0;
  let skipped = 0;
  if (autoApproveOn() && parsed > 0) {
    const { rows } = await query(
      `SELECT id FROM videos WHERE source_id = $1 AND parse_status = 'parsed' AND created_at >= $2 ORDER BY published_at, id`,
      [source.id, started],
    );
    for (let i = 0; i < rows.length; i += 500) {
      const res = await tx((c) => bulkApproveVideos(c, rows.slice(i, i + 500).map((r) => r.id)));
      approved += res.approved;
      skipped += res.failed.length;
    }
  }

  await query('UPDATE sources SET last_checked_at = now() WHERE id = $1', [source.id]);
  return { source: source.channel_title || source.channel_id, newVideos, parsed, approved, skipped };
}

/**
 * Collects specific videos right away (from a live-update message): saves new ones and puts readable
 * battles live; re-reads videos not yet live whose title changed. Already-live battles are left alone.
 */
export async function collectVideos(source, youtubeIds) {
  const ids = [...new Set(youtubeIds)].slice(0, 50);
  if (!ids.length) return { newVideos: 0, approved: 0, retitled: 0 };
  const { rows: existing } = await query('SELECT id, youtube_video_id, title, parse_status FROM videos WHERE youtube_video_id = ANY($1)', [ids]);
  const byId = new Map(existing.map((v) => [v.youtube_video_id, v]));
  // Premieres and streams that haven't finished go on the site once they're watchable (the next check).
  const details = (await getVideos(ids)).filter((v) => v.live === 'none');
  const fresh = details.filter((v) => !byId.has(v.youtubeVideoId));
  const retitle = details.filter((v) => {
    const old = byId.get(v.youtubeVideoId);
    return old && old.title !== v.title && ['needs_review', 'not_battle', 'parsed'].includes(old.parse_status);
  });

  if (fresh.length) await savePage(fresh, source);
  for (const r of await buildRecords(retitle, source)) {
    await query('UPDATE videos SET title = $2, parse_status = $3, parsed_json = $4 WHERE youtube_video_id = $1',
      [r.youtube_video_id, r.title, r.parse_status, r.parsed_json]);
  }

  let approved = 0;
  const touched = [...fresh, ...retitle].map((v) => v.youtubeVideoId);
  if (autoApproveOn() && touched.length) {
    const { rows } = await query(`SELECT id FROM videos WHERE youtube_video_id = ANY($1) AND parse_status = 'parsed' ORDER BY published_at`, [touched]);
    if (rows.length) approved = (await tx((c) => bulkApproveVideos(c, rows.map((r) => r.id)))).approved;
  }
  return { newVideos: fresh.length, approved, retitled: retitle.length };
}

/** Refreshes view counts on the oldest stats, so stored YouTube data doesn't go stale. */
/** Saves today's view count for these videos (one row per video per day). */
export async function recordViews(youtubeIds) {
  if (!youtubeIds.length) return;
  await query(
    `INSERT INTO video_view_history (video_id, day, view_count)
     SELECT id, current_date, view_count FROM videos WHERE youtube_video_id = ANY($1) AND view_count IS NOT NULL
     ON CONFLICT (video_id, day) DO UPDATE SET view_count = EXCLUDED.view_count`,
    [youtubeIds],
  );
}

export async function refreshStats() {
  const { rows } = await query(
    // Everything weekly; battles from the last 45 days daily, so "trending" has fresh numbers.
    `SELECT youtube_video_id FROM videos
     WHERE stats_refreshed_at IS NULL OR stats_refreshed_at < now() - ($1 || ' days')::interval
        OR (published_at > now() - interval '45 days' AND stats_refreshed_at < now() - interval '20 hours')
     ORDER BY stats_refreshed_at NULLS FIRST LIMIT $2`,
    [String(STATS_REFRESH_DAYS), STATS_REFRESH_LIMIT],
  );
  if (rows.length === 0) return 0;
  const fresh = await getVideos(rows.map((r) => r.youtube_video_id));
  if (fresh.length) {
    await query(
      `UPDATE videos v SET view_count = r.view_count, thumbnail_url = r.thumbnail_url,
                           title = r.title, duration_seconds = coalesce(r.duration_seconds, v.duration_seconds), stats_refreshed_at = now()
       FROM jsonb_to_recordset($1::jsonb) AS r(id text, view_count bigint, thumbnail_url text, title text, duration_seconds int)
       WHERE v.youtube_video_id = r.id`,
      [JSON.stringify(fresh.map((v) => ({ id: v.youtubeVideoId, view_count: v.viewCount, thumbnail_url: v.thumbnailUrl, title: v.title, duration_seconds: v.durationSeconds })))],
    );
    await recordViews(fresh.map((v) => v.youtubeVideoId));
  }
  return fresh.length;
}

export async function runCollector({ onProgress } = {}) {
  const { rows: sources } = await query('SELECT * FROM sources WHERE active ORDER BY id');
  const results = [];
  for (const source of sources) {
    try {
      results.push(await collectSource(source, { onProgress }));
    } catch (err) {
      // One broken channel shouldn't stop the others.
      results.push({ source: source.channel_title || source.channel_id, error: err.message });
    }
  }
  const refreshed = await refreshStats();
  return { results, refreshed };
}
