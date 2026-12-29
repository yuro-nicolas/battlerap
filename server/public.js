// Read-only API for the public site. Only approved, published battles are visible.
import { Router } from 'express';
import { query } from '../src/db.js';
import { HttpError, many } from './services.js';
import { publicSubmissionsRouter } from './submissions.js';
import { eventsRouter, upcomingEvents } from './events.js';
import { musicRouter, musicForEmcee, onRecordTogether } from './music.js';
import { normalizeAlias } from '../src/parser.js';

const PAGE = 30;

// Sides of battle `b` as [{ side, members: [{ name, slug }] }], ordered by side.
const SIDES = `(
  SELECT coalesce(jsonb_agg(jsonb_build_object('side', s.side, 'members', s.members) ORDER BY s.side), '[]'::jsonb)
  FROM (
    SELECT bp.side, jsonb_agg(jsonb_build_object('name', e.display_name, 'slug', e.slug) ORDER BY e.display_name) AS members
    FROM battle_participants bp JOIN emcees e ON e.id = bp.emcee_id
    WHERE bp.battle_id = b.id GROUP BY bp.side
  ) s
)`;

const BATTLE_FIELDS = `
  b.id, b.title, b.format, b.battle_date, b.winner_side,
  v.youtube_video_id, v.thumbnail_url, v.view_count,
  l.name AS league, l.slug AS league_slug,
  ${SIDES} AS sides`;

const BATTLE_FROM = `
  FROM battles b
  LEFT JOIN videos v ON v.id = b.video_id
  LEFT JOIN leagues l ON l.id = b.league_id`;

// Views gained a day over the last week, from the daily view history. Battles too new to have
// two days of history use their average views a day since upload (last 60 days only).
const TRENDING = `
  WITH win AS (
    SELECT video_id,
           (array_agg(view_count ORDER BY day DESC))[1] - (array_agg(view_count ORDER BY day))[1] AS gained,
           max(day) - min(day) AS days
    FROM video_view_history WHERE day >= current_date - 8 GROUP BY video_id
  )
  SELECT * FROM (
    SELECT ${BATTLE_FIELDS},
           round(CASE WHEN w.days >= 1 THEN w.gained::numeric / w.days
                      ELSE v.view_count / greatest(1, extract(epoch FROM now() - v.published_at) / 86400)::numeric END)::int AS views_per_day
    ${BATTLE_FROM} LEFT JOIN win w ON w.video_id = v.id
    WHERE b.status = 'published'
      AND (w.days >= 1 OR (v.view_count IS NOT NULL AND v.published_at > now() - interval '60 days'))
  ) t WHERE views_per_day > 0
  ORDER BY views_per_day DESC, id DESC LIMIT 12`;

// Address of emcee `e`'s photo, when they have one. The version busts browser caches after a change.
const EMCEE_PHOTO = `CASE WHEN e.photo_version > 0 THEN '/media/emcees/' || e.slug || '?v=' || e.photo_version END AS photo_url`;

// Thumbnail of emcee `e`'s most recent battle, used as their card image.
const EMCEE_THUMB = `(
  SELECT jsonb_build_object('thumbnail_url', v.thumbnail_url, 'youtube_video_id', v.youtube_video_id)
  FROM battle_participants tp
  JOIN battles tb ON tb.id = tp.battle_id AND tb.status = 'published'
  JOIN videos v ON v.id = tb.video_id
  WHERE tp.emcee_id = e.id
  ORDER BY tb.battle_date DESC NULLS LAST LIMIT 1
) AS cover`;

const pageOf = (q) => Math.max(1, Math.min(1000, Number(q.page) || 1));

const splitTeam = (name) => String(name ?? '').split(/\s*&\s*/).map((m) => m.trim()).filter(Boolean);

/**
 * Looks up emcee profiles (with visible battles) for a set of typed names.
 * Returns Map(normalizedName -> { emcee_id, slug, youtube_video_id, thumbnail_url }) using each one's latest battle.
 */
async function profilesFor(names) {
  const norms = [...new Set(names.map(normalizeAlias).filter(Boolean))];
  if (!norms.length) return new Map();
  const { rows } = await query(
    `SELECT DISTINCT ON (a.normalized_alias) a.normalized_alias, e.id AS emcee_id, e.slug, e.display_name,
            v.youtube_video_id, v.thumbnail_url
     FROM emcee_aliases a
     JOIN emcees e ON e.id = a.emcee_id
     JOIN battle_participants bp ON bp.emcee_id = e.id
     JOIN battles b ON b.id = bp.battle_id AND b.status = 'published'
     LEFT JOIN videos v ON v.id = b.video_id
     WHERE a.normalized_alias = ANY($1)
     ORDER BY a.normalized_alias, b.battle_date DESC NULLS LAST`,
    [norms],
  );
  return new Map(rows.map((r) => [r.normalized_alias, r]));
}

function teamWith(name, profiles) {
  const members = splitTeam(name).map((m) => {
    const p = profiles.get(normalizeAlias(m));
    return { name: m, slug: p?.slug ?? null };
  });
  const pic = splitTeam(name).map((m) => profiles.get(normalizeAlias(m))).find((p) => p?.youtube_video_id || p?.thumbnail_url);
  return { name, members, cover: pic ? { youtube_video_id: pic.youtube_video_id, thumbnail_url: pic.thumbnail_url } : null };
}

const roundLabel = (round) => (round === 1 ? 'Final' : round === 2 ? 'Semifinals' : round === 3 ? 'Quarterfinals' : `Round of ${2 ** round}`);

/** A profile text built only from the archive's own numbers, for emcees without a written bio. */
function autoBio(emcee, battles, leagues, dated) {
  const names = leagues.sort((a, b) => b.battles - a.battles).map((l) => l.name);
  const shown = names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} other leagues`] : names;
  const list = shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}` : shown[0];
  const first = dated.length ? new Date(dated.at(-1)).getFullYear() : null;
  const top = battles.filter((b) => Number(b.view_count) > 0).sort((a, b) => Number(b.view_count) - Number(a.view_count))[0];
  const rivals = top?.sides.filter((s) => s.side !== top.my_side).flatMap((s) => s.members.map((m) => m.name)).join(' and ');
  return [
    `${emcee.name} has ${battles.length === 1 ? 'one battle' : `${battles.length} battles`} on record${list ? ` in ${list}` : ''}${first ? `, ${battles.length === 1 ? 'from' : 'going back to'} ${first}` : ''}.`,
    battles.length > 1 && rivals ? `The most watched is against ${rivals}, with ${new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(Number(top.view_count))} views.` : '',
  ].filter(Boolean).join(' ');
}

export function publicRouter() {
  const r = Router();
  r.use(publicSubmissionsRouter());
  r.use(eventsRouter());
  r.use(musicRouter());

  r.get('/home', async (req, res) => {
    const [stats, latest, top, leagues, rows, trending, events] = await Promise.all([
      query(`SELECT
               (SELECT count(*)::int FROM battles WHERE status = 'published') AS battles,
               (SELECT count(DISTINCT bp.emcee_id)::int FROM battle_participants bp
                  JOIN battles b ON b.id = bp.battle_id AND b.status = 'published') AS emcees,
               (SELECT count(DISTINCT league_id)::int FROM battles WHERE status = 'published') AS leagues`),
      query(`SELECT ${BATTLE_FIELDS} ${BATTLE_FROM} WHERE b.status = 'published'
             ORDER BY b.battle_date DESC NULLS LAST, b.id DESC LIMIT 16`),
      query(`SELECT e.display_name AS name, e.slug, count(*)::int AS battles, ${EMCEE_THUMB}, ${EMCEE_PHOTO}
             FROM battle_participants bp
             JOIN battles b ON b.id = bp.battle_id AND b.status = 'published'
             JOIN emcees e ON e.id = bp.emcee_id
             GROUP BY e.id ORDER BY battles DESC, e.display_name LIMIT 10`),
      query(`SELECT l.name, l.slug, count(b.id)::int AS battles
             FROM leagues l LEFT JOIN battles b ON b.league_id = l.id AND b.status = 'published'
             GROUP BY l.id HAVING count(b.id) > 0 ORDER BY battles DESC, l.name`),
      // The newest 16 battles of each league, for the per-league rows.
      query(`SELECT * FROM (
               SELECT ${BATTLE_FIELDS},
                      row_number() OVER (PARTITION BY b.league_id ORDER BY b.battle_date DESC NULLS LAST, b.id DESC) AS rn
               ${BATTLE_FROM} WHERE b.status = 'published' AND b.league_id IS NOT NULL
             ) x WHERE rn <= 16 ORDER BY league_slug, rn`),
      query(TRENDING),
      upcomingEvents(),
    ]);
    const byLeague = leagues.rows.map((l) => ({
      ...l,
      items: rows.rows.filter((b) => b.league_slug === l.slug).map(({ rn, ...b }) => b),
    }));
    res.json({ stats: stats.rows[0], latest: latest.rows, trending: trending.rows, events, topEmcees: top.rows, leagues: leagues.rows, leagueRows: byLeague });
  });

  r.get('/battles', async (req, res) => {
    const page = pageOf(req.query);
    const params = [];
    const where = [`b.status = 'published'`];
    // Several leagues or years can be picked at once: ?league=fliptop,sunugan&year=2023,2024
    const leagues = many(req.query.league ?? '');
    if (leagues.length) {
      params.push(leagues);
      where.push(`l.slug = ANY($${params.length}::text[])`);
    }
    const yrs = many(req.query.year ?? '').filter((y) => /^\d{4}$/.test(y)).map(Number);
    if (yrs.length) {
      params.push(yrs);
      where.push(`extract(year FROM b.battle_date)::int = ANY($${params.length}::int[])`);
    }
    if (req.query.q) {
      params.push(`%${String(req.query.q).trim()}%`);
      where.push(`(b.title ILIKE $${params.length} OR EXISTS (
        SELECT 1 FROM battle_participants bp
        JOIN emcee_aliases a ON a.emcee_id = bp.emcee_id
        WHERE bp.battle_id = b.id AND a.alias ILIKE $${params.length}))`);
    }
    params.push(PAGE, (page - 1) * PAGE);
    const [list, years] = await Promise.all([
      query(
        `SELECT ${BATTLE_FIELDS}, count(*) OVER()::int AS total ${BATTLE_FROM}
         WHERE ${where.join(' AND ')}
         ORDER BY ${req.query.sort === 'views' ? 'v.view_count DESC NULLS LAST, ' : ''}b.battle_date DESC NULLS LAST, b.id DESC
         LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params,
      ),
      query(`SELECT DISTINCT extract(year FROM battle_date)::int AS year FROM battles
             WHERE status = 'published' AND battle_date IS NOT NULL ORDER BY year DESC`),
    ]);
    res.json({
      items: list.rows.map(({ total, ...b }) => b),
      total: list.rows[0]?.total ?? 0,
      page,
      pageSize: PAGE,
      years: years.rows.map((y) => y.year),
    });
  });

  r.get('/battles/:id', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new HttpError(404, 'Battle not found');
    const { rows } = await query(
      `SELECT ${BATTLE_FIELDS}, b.result_source_url, b.result_auto, b.votes, v.title AS video_title,
              (SELECT t.summary FROM transcripts t WHERE t.battle_id = b.id AND t.status = 'draft') AS summary
       ${BATTLE_FROM} WHERE b.id = $1 AND b.status = 'published'`,
      [id],
    );
    if (!rows.length) throw new HttpError(404, 'Battle not found');
    const battle = rows[0];

    // Other battles with exactly the same people (rematches), for 1v1 battles.
    let rematches = [];
    if (battle.format === '1v1') {
      const r2 = await query(
        `SELECT ${BATTLE_FIELDS} ${BATTLE_FROM}
         WHERE b.status = 'published' AND b.id <> $1 AND b.format = '1v1'
           AND (SELECT array_agg(emcee_id ORDER BY emcee_id) FROM battle_participants WHERE battle_id = b.id)
             = (SELECT array_agg(emcee_id ORDER BY emcee_id) FROM battle_participants WHERE battle_id = $1)
         ORDER BY b.battle_date DESC`,
        [id],
      );
      rematches = r2.rows;
    }
    // More battles featuring anyone from this battle.
    const related = await query(
      `SELECT ${BATTLE_FIELDS} ${BATTLE_FROM}
       WHERE b.status = 'published' AND b.id <> $1 AND NOT (b.id = ANY($2))
         AND EXISTS (
           SELECT 1 FROM battle_participants p
           WHERE p.battle_id = b.id
             AND p.emcee_id IN (SELECT emcee_id FROM battle_participants WHERE battle_id = $1))
       ORDER BY b.battle_date DESC NULLS LAST LIMIT 16`,
      [id, rematches.map((x) => x.id)],
    );
    res.json({ ...battle, rematches, related: related.rows });
  });

  r.get('/battles/:id/transcript', async (req, res) => {
    const id = Number(req.params.id);
    const { rows } = await query(
      `SELECT l.id, l.round, l.side, l.start_seconds AS at, l.text
       FROM transcript_lines l
       JOIN transcripts t ON t.battle_id = l.battle_id AND t.status = 'draft'
       JOIN battles b ON b.id = l.battle_id AND b.status = 'published'
       WHERE l.battle_id = $1 ORDER BY l.position`, [Number.isInteger(id) && id > 0 && id < 2 ** 31 ? id : 0]);
    res.json({ lines: rows });
  });

  // Where an emcee, crew or release gets named in battles.
  r.get('/mentions/:kind/:slug', async (req, res) => {
    const table = { emcee: 'emcees', crew: 'crews', release: 'releases' }[req.params.kind];
    if (!table) throw new HttpError(404, 'Not found');
    const { rows } = await query(
      `SELECT DISTINCT ON (b.id) b.id AS battle_id, b.title, b.battle_date, l.text, l.start_seconds AS at,
              (SELECT string_agg(e.display_name, ' & ' ORDER BY e.display_name) FROM battle_participants bp
               JOIN emcees e ON e.id = bp.emcee_id WHERE bp.battle_id = b.id AND bp.side = l.side) AS speaker
       FROM ${table} x JOIN mentions m ON m.kind = $2 AND m.target_id = x.id AND m.ok
       JOIN transcript_lines l ON l.id = m.line_id
       JOIN transcripts t ON t.battle_id = l.battle_id AND t.status = 'draft'
       JOIN battles b ON b.id = l.battle_id AND b.status = 'published'
       WHERE x.slug = $1 ORDER BY b.id, l.position`, [req.params.slug, req.params.kind]);
    rows.sort((a, b) => new Date(b.battle_date ?? 0) - new Date(a.battle_date ?? 0));
    res.json({ battles: rows.length, items: rows.slice(0, 12) });
  });

  // Search inside what was said, across every battle.
  r.get('/lines', async (req, res) => {
    const q = String(req.query.q ?? '').trim().slice(0, 100);
    if (q.length < 3) return res.json({ items: [] });
    const { rows } = await query(
      `SELECT l.id, l.text, l.round, l.side, l.start_seconds AS at, b.id AS battle_id, b.title,
              (SELECT string_agg(e.display_name, ' & ' ORDER BY e.display_name) FROM battle_participants bp
               JOIN emcees e ON e.id = bp.emcee_id WHERE bp.battle_id = b.id AND bp.side = l.side) AS speaker
       FROM transcript_lines l
       JOIN transcripts t ON t.battle_id = l.battle_id AND t.status = 'draft'
       JOIN battles b ON b.id = l.battle_id AND b.status = 'published'
       LEFT JOIN videos v ON v.id = b.video_id
       WHERE l.side IS NOT NULL AND l.text ILIKE $1
       ORDER BY v.view_count DESC NULLS LAST, l.position LIMIT 30`,
      [`%${q.replace(/[\\%_]/g, '\\$&')}%`]);
    return res.json({ items: rows });
  });

  r.get('/emcees', async (req, res) => {
    const page = pageOf(req.query);
    // Each sort has a natural direction (most first, or A to Z); dir=asc|desc overrides it.
    const key = ['battles', 'views', 'name'].includes(req.query.sort) ? req.query.sort : 'battles';
    const natural = key === 'name' ? 'ASC' : 'DESC';
    const dir = req.query.dir === 'asc' ? 'ASC' : req.query.dir === 'desc' ? 'DESC' : natural;
    const SORTS = {
      battles: `battles ${dir}, e.display_name`,
      views: `views ${dir}, battles ${dir}, e.display_name`,
      name: `lower(e.display_name) ${dir}, e.display_name ${dir}`,
    };
    const sort = SORTS[key];
    const params = [];
    let filter = '';
    if (req.query.q) {
      params.push(`%${String(req.query.q).trim()}%`);
      filter = `AND EXISTS (SELECT 1 FROM emcee_aliases a WHERE a.emcee_id = e.id AND a.alias ILIKE $1)`;
    }
    // Only battles in the picked leagues count (and only emcees who battled there show).
    const leagues = many(req.query.league);
    let inLeagues = '';
    if (leagues.length) {
      params.push(leagues);
      inLeagues = `AND b.league_id IN (SELECT id FROM leagues WHERE slug = ANY($${params.length}::text[]))`;
    }
    params.push(60, (page - 1) * 60);
    const { rows } = await query(
      `SELECT e.display_name AS name, e.slug, count(*)::int AS battles,
              coalesce(sum(v.view_count), 0)::bigint AS views,
              max(b.battle_date) AS last_battle, ${EMCEE_THUMB}, ${EMCEE_PHOTO}, count(*) OVER()::int AS total
       FROM emcees e
       JOIN battle_participants bp ON bp.emcee_id = e.id
       JOIN battles b ON b.id = bp.battle_id AND b.status = 'published' ${inLeagues}
       LEFT JOIN videos v ON v.id = b.video_id
       WHERE true ${filter}
       GROUP BY e.id
       ORDER BY ${sort}
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    res.json({ items: rows.map(({ total, views, ...e }) => ({ ...e, views: Number(views) })), total: rows[0]?.total ?? 0, page, pageSize: 60 });
  });

  r.get('/emcees/:slug', async (req, res) => {
    const { rows } = await query(
      `SELECT e.id, e.display_name AS name, e.slug, e.hometown, e.region, e.lat, e.lng, e.active_since,
              e.bio, e.links, e.photo_credit, ${EMCEE_PHOTO},
              (SELECT array_agg(a.alias ORDER BY a.alias) FROM emcee_aliases a
                WHERE a.emcee_id = e.id AND a.alias <> e.display_name) AS aliases
       FROM emcees e WHERE e.slug = $1`,
      [req.params.slug],
    );
    if (!rows.length) throw new HttpError(404, 'Emcee not found');
    const emcee = rows[0];

    const [battles, opponents, music] = await Promise.all([
      query(
        `SELECT ${BATTLE_FIELDS}, me.side AS my_side ${BATTLE_FROM}
         JOIN battle_participants me ON me.battle_id = b.id AND me.emcee_id = $1
         WHERE b.status = 'published'
         ORDER BY b.battle_date DESC NULLS LAST, b.id DESC`,
        [emcee.id],
      ),
      query(
        `SELECT e.display_name AS name, e.slug, count(*)::int AS times
         FROM battle_participants me
         JOIN battles b ON b.id = me.battle_id AND b.status = 'published'
         JOIN battle_participants op ON op.battle_id = me.battle_id AND op.side <> me.side
         JOIN emcees e ON e.id = op.emcee_id
         WHERE me.emcee_id = $1
         GROUP BY e.id HAVING count(*) > 1
         ORDER BY times DESC, e.display_name LIMIT 5`,
        [emcee.id],
      ),
      musicForEmcee(emcee.id),
    ]);
    if (!battles.rows.length) throw new HttpError(404, 'Emcee not found');

    const list = battles.rows;
    const leagueCounts = {};
    for (const b of list) if (b.league) leagueCounts[b.league_slug] = { name: b.league, slug: b.league_slug, battles: (leagueCounts[b.league_slug]?.battles ?? 0) + 1 };
    const dated = list.filter((b) => b.battle_date).map((b) => b.battle_date);
    const views = list.reduce((sum, b) => sum + Number(b.view_count ?? 0), 0);
    // Results only count when a source backs them (see the result_needs_source constraint).
    // The record counts one-on-one battles only: Royal Rumbles and Dos por Dos don't count.
    const decided = list.filter((b) => b.winner_side && b.format === '1v1');
    const wins = decided.filter((b) => b.winner_side === b.my_side).length;
    for (const b of list) b.result = b.winner_side ? (b.winner_side === b.my_side ? 'W' : 'L') : null;

    res.json({
      ...emcee,
      id: undefined,
      auto_bio: emcee.bio ? null : autoBio(emcee, list, Object.values(leagueCounts), dated),
      battles: list,
      stats: {
        battles: list.length,
        first: dated.length ? dated.at(-1) : null,
        last: dated.length ? dated[0] : null,
        leagues: Object.values(leagueCounts).sort((a, b) => b.battles - a.battles),
        record: decided.length ? { wins, losses: decided.length - wins } : null,
        views,
      },
      opponents: opponents.rows,
      music,
    });
  });

  r.get('/leagues', async (req, res) => {
    const { rows } = await query(
      `SELECT l.name, l.slug, l.region, l.city, l.lat, l.lng, l.founded_year,
              (SELECT v.youtube_video_id FROM battles cb JOIN videos v ON v.id = cb.video_id
               WHERE cb.league_id = l.id AND cb.status = 'published' ORDER BY cb.battle_date DESC NULLS LAST LIMIT 1) AS cover_video,
              count(DISTINCT b.id)::int AS battles,
              count(DISTINCT bp.emcee_id)::int AS emcees,
              min(b.battle_date) AS first, max(b.battle_date) AS last
       FROM leagues l
       JOIN battles b ON b.league_id = l.id AND b.status = 'published'
       LEFT JOIN battle_participants bp ON bp.battle_id = b.id
       GROUP BY l.id ORDER BY battles DESC, l.name`,
    );
    res.json(rows);
  });

  // The years a league has battles in, newest first (for its year filter).
  r.get('/leagues/:slug/years', async (req, res) => {
    const { rows } = await query(
      `SELECT DISTINCT extract(year FROM b.battle_date)::int AS year FROM battles b JOIN leagues l ON l.id = b.league_id
       WHERE l.slug = $1 AND b.status = 'published' AND b.battle_date IS NOT NULL ORDER BY year DESC`, [req.params.slug]);
    res.json(rows.map((r) => r.year));
  });

  r.get('/leagues/:slug', async (req, res) => {
    const { rows } = await query(
      `SELECT l.id, l.name, l.slug, l.region, l.city, l.lat, l.lng, l.description, l.banner_url, l.tournament_name, l.founded_year,
              count(DISTINCT b.id)::int AS battles,
              count(DISTINCT bp.emcee_id)::int AS emcees,
              min(b.battle_date) AS first, max(b.battle_date) AS last
       FROM leagues l
       LEFT JOIN battles b ON b.league_id = l.id AND b.status = 'published'
       LEFT JOIN battle_participants bp ON bp.battle_id = b.id
       WHERE l.slug = $1 GROUP BY l.id`,
      [req.params.slug],
    );
    if (!rows.length) throw new HttpError(404, 'League not found');
    const league = rows[0];

    const [champions, cover] = await Promise.all([
      query(
        `SELECT series, event, year, champion_name, position FROM league_champions
         WHERE league_id = $1 ORDER BY year DESC, position`,
        [league.id],
      ),
      // Banner fallback: the league's newest battle thumbnail.
      query(
        `SELECT v.youtube_video_id, v.thumbnail_url FROM battles b JOIN videos v ON v.id = b.video_id
         WHERE b.league_id = $1 AND b.status = 'published'
         ORDER BY b.battle_date DESC NULLS LAST LIMIT 1`,
        [league.id],
      ),
    ]);

    const [profiles, tournaments] = await Promise.all([
      profilesFor(champions.rows.flatMap((c) => splitTeam(c.champion_name))),
      query(
        `SELECT t.id, t.slug, t.name, t.series, t.event, t.year, t.status,
                (SELECT CASE m.winner WHEN 1 THEN m.side_a WHEN 2 THEN m.side_b END
                 FROM tournament_matches m WHERE m.tournament_id = t.id AND m.round = 1 AND m.position = 0) AS final_winner
         FROM tournaments t WHERE t.league_id = $1 ORDER BY t.year DESC, t.id DESC`,
        [league.id],
      ),
    ]);
    const tournamentFor = (c) => tournaments.rows.find((t) => t.series === c.series && t.year === c.year && (t.event ?? null) === (c.event ?? null))
      ?? tournaments.rows.find((t) => t.series === c.series && t.year === c.year);

    // One group per series, in the order the series first appear in the editor.
    const groups = new Map();
    for (const c of [...champions.rows].sort((a, b) => a.position - b.position)) {
      if (!groups.has(c.series)) groups.set(c.series, []);
    }
    for (const c of champions.rows) {
      const team = teamWith(c.champion_name, profiles);
      groups.get(c.series).push({
        year: c.year,
        event: c.event,
        champion_name: c.champion_name,
        members: team.members,
        cover: team.cover,
        tournament_slug: tournamentFor(c)?.slug ?? null,
      });
    }

    // Tournament list: the champion comes from the bracket's final, or else the champions list.
    const tournamentList = tournaments.rows.map((t) => {
      const fromList = champions.rows.find((c) => c.series === t.series && c.year === t.year && (c.event ?? null) === (t.event ?? null))
        ?? champions.rows.find((c) => c.series === t.series && c.year === t.year);
      return {
        slug: t.slug, name: t.name, year: t.year, status: t.status, event: t.event,
        champion: t.final_winner ?? fromList?.champion_name ?? null,
      };
    });

    res.json({
      ...league,
      id: undefined,
      champions: [...groups.entries()].map(([series, items]) => ({ series, items })),
      tournaments: tournamentList,
      cover: cover.rows[0] ?? null,
    });
  });

  r.get('/tournaments/:slug', async (req, res) => {
    const { rows } = await query(
      `SELECT t.id, t.slug, t.name, t.series, t.event, t.year, t.size, t.status, t.league_id,
              l.name AS league, l.slug AS league_slug
       FROM tournaments t JOIN leagues l ON l.id = t.league_id WHERE t.slug = $1`,
      [req.params.slug],
    );
    if (!rows.length) throw new HttpError(404, 'Tournament not found');
    const t = rows[0];
    const [matchRows, champRow] = await Promise.all([
      query('SELECT round, position, side_a, side_b, winner, battle_id FROM tournament_matches WHERE tournament_id = $1', [t.id]),
      query(
        `SELECT champion_name FROM league_champions
         WHERE league_id = $1 AND series = $2 AND year = $3 AND coalesce(event, '') = coalesce($4, '')
         UNION ALL
         SELECT champion_name FROM league_champions WHERE league_id = $1 AND series = $2 AND year = $3
         LIMIT 1`,
        [t.league_id, t.series, t.year, t.event],
      ),
    ]);
    const matches = matchRows.rows;
    const final = matches.find((m) => m.round === 1 && m.position === 0);
    const championName = (final?.winner ? (final.winner === 1 ? final.side_a : final.side_b) : null) ?? champRow.rows[0]?.champion_name ?? null;
    const runnerUpName = final?.winner ? (final.winner === 1 ? final.side_b : final.side_a) : null;

    const names = matches.flatMap((m) => [...splitTeam(m.side_a), ...splitTeam(m.side_b)]);
    if (championName) names.push(...splitTeam(championName));
    const profiles = await profilesFor(names);

    // Find each match's battle: the league's battle with exactly these emcees, closest to the tournament year.
    const ids = (name) => splitTeam(name).map((m) => profiles.get(normalizeAlias(m))?.emcee_id);
    const keyOf = (list) => [...list].sort((a, b) => a - b).join(',');
    const { rows: battles } = await query(
      `SELECT b.id, b.battle_date, v.youtube_video_id, v.thumbnail_url,
              (SELECT array_agg(emcee_id ORDER BY emcee_id) FROM battle_participants WHERE battle_id = b.id) AS emcees
       FROM battles b LEFT JOIN videos v ON v.id = b.video_id
       WHERE b.league_id = $1 AND b.status = 'published'
         AND (b.battle_date IS NULL OR extract(year FROM b.battle_date) BETWEEN $2 - 1 AND $2 + 1)`,
      [t.league_id, t.year],
    );
    const byKey = new Map();
    for (const b of battles) {
      const k = keyOf(b.emcees ?? []);
      if (!byKey.has(k)) byKey.set(k, []);
      byKey.get(k).push(b);
    }
    const yearOf = (b) => (b.battle_date ? new Date(b.battle_date).getFullYear() : null);
    const pick = (list) => [...list].sort((a, b) => {
      const da = yearOf(a) === null ? 9 : Math.abs(yearOf(a) - t.year) + (yearOf(a) < t.year ? 0.5 : 0);
      const db = yearOf(b) === null ? 9 : Math.abs(yearOf(b) - t.year) + (yearOf(b) < t.year ? 0.5 : 0);
      return da - db;
    })[0];
    const manual = new Map(battles.map((b) => [b.id, b]));
    const extra = matches.filter((m) => m.battle_id && !manual.has(m.battle_id)).map((m) => m.battle_id);
    if (extra.length) {
      const { rows: more } = await query(
        `SELECT b.id, v.youtube_video_id, v.thumbnail_url FROM battles b LEFT JOIN videos v ON v.id = b.video_id
         WHERE b.id = ANY($1) AND b.status = 'published'`,
        [extra],
      );
      for (const b of more) manual.set(b.id, b);
    }
    const battleFor = (m) => {
      if (m.battle_id) return manual.get(m.battle_id) ?? null;
      const a = ids(m.side_a);
      const b2 = ids(m.side_b);
      if (!a.length || !b2.length || [...a, ...b2].some((x) => !x)) return null;
      const found = byKey.get(keyOf([...a, ...b2]));
      return found ? pick(found) : null;
    };

    const rounds = [];
    for (let r = Math.log2(t.size); r >= 1; r--) {
      const slots = [];
      for (let p = 0; p < 2 ** (r - 1); p++) {
        const m = matches.find((x) => x.round === r && x.position === p);
        const battle = m ? battleFor(m) : null;
        slots.push({
          position: p,
          sides: [m?.side_a, m?.side_b].map((name, i) => (name ? { ...teamWith(name, profiles), cover: undefined, winner: m.winner === i + 1 } : null)),
          battle: battle ? { id: battle.id, youtube_video_id: battle.youtube_video_id, thumbnail_url: battle.thumbnail_url } : null,
        });
      }
      rounds.push({ round: r, label: roundLabel(r), matches: slots });
    }

    // Short winner profile: battles and titles in this league.
    let champion = null;
    if (championName) {
      const team = teamWith(championName, profiles);
      const memberIds = splitTeam(championName).map((m) => profiles.get(normalizeAlias(m))?.emcee_id).filter(Boolean);
      const [battleCount, titleRows] = await Promise.all([
        memberIds.length ? query(
          `SELECT bp.emcee_id, count(*)::int AS n FROM battle_participants bp
           JOIN battles b ON b.id = bp.battle_id AND b.status = 'published' AND b.league_id = $2
           WHERE bp.emcee_id = ANY($1) GROUP BY bp.emcee_id`,
          [memberIds, t.league_id],
        ) : { rows: [] },
        query('SELECT series, year, event, champion_name FROM league_champions WHERE league_id = $1', [t.league_id]),
      ]);
      const norms = new Set(splitTeam(championName).map(normalizeAlias));
      const titles = titleRows.rows
        .filter((c) => splitTeam(c.champion_name).some((m) => norms.has(normalizeAlias(m))))
        .sort((a, b) => b.year - a.year)
        .map((c) => ({ series: c.series, year: c.year, event: c.event }));
      champion = {
        ...team,
        league_battles: battleCount.rows.reduce((max, r) => Math.max(max, r.n), 0),
        titles,
        runner_up: runnerUpName ? teamWith(runnerUpName, profiles).members : null,
      };
    }

    res.json({
      slug: t.slug, name: t.name, series: t.series, event: t.event, year: t.year, size: t.size, status: t.status,
      league: t.league, league_slug: t.league_slug,
      champion,
      rounds,
    });
  });

  // Matches names anywhere, then close spellings ("lhipkrm" finds Lhipkram) through trigram similarity.
  r.get('/search', async (req, res) => {
    const q = String(req.query.q ?? '').trim().slice(0, 80);
    if (q.length < 2) return res.json({ emcees: [], battles: [], fuzzy: false });
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
    const norm = normalizeAlias(q);
    const emcees = await query(
      `WITH m AS (
         SELECT a.emcee_id,
                max(CASE WHEN a.normalized_alias = $2 THEN 4
                         WHEN $2 <> '' AND a.normalized_alias LIKE $2 || '%' THEN 3
                         WHEN a.alias ILIKE $1 THEN 2
                         ELSE similarity(a.normalized_alias, $2) END) AS score
         FROM emcee_aliases a
         WHERE a.alias ILIKE $1 OR ($2 <> '' AND (a.normalized_alias LIKE '%' || $2 || '%' OR a.normalized_alias % $2))
         GROUP BY a.emcee_id
       )
       SELECT e.id, e.display_name AS name, e.slug, count(bp.battle_id)::int AS battles, m.score >= 2 AS direct, ${EMCEE_THUMB}, ${EMCEE_PHOTO}
       FROM m JOIN emcees e ON e.id = m.emcee_id
       JOIN battle_participants bp ON bp.emcee_id = e.id
       JOIN battles b ON b.id = bp.battle_id AND b.status = 'published'
       GROUP BY e.id, m.score
       ORDER BY m.score DESC, battles DESC LIMIT 8`,
      [like, norm],
    );
    const direct = emcees.rows.filter((e) => e.direct);
    // Without a direct name match, show the battles of the closest names instead.
    const ids = (direct.length ? direct : emcees.rows.slice(0, 3)).map((e) => e.id);
    const battles = await query(
      `SELECT ${BATTLE_FIELDS} ${BATTLE_FROM}
       WHERE b.status = 'published' AND (b.title ILIKE $1 OR EXISTS (
         SELECT 1 FROM battle_participants bp WHERE bp.battle_id = b.id AND bp.emcee_id = ANY($2)))
       ORDER BY b.battle_date DESC NULLS LAST, b.id DESC LIMIT 12`,
      [like, ids],
    );
    res.json({
      emcees: emcees.rows.map(({ id, direct: d, ...e }) => e),
      battles: battles.rows,
      fuzzy: !direct.length && emcees.rows.length > 0,
    });
  });

  // Two emcees side by side: their numbers, their battles against each other, and opponents they share.
  r.get('/compare', async (req, res) => {
    const slugs = [req.query.a, req.query.b].map((v) => String(v ?? ''));
    if (!slugs[0] || !slugs[1] || slugs[0] === slugs[1]) throw new HttpError(400, 'Pick two different emcees');
    const people = await Promise.all(slugs.map(async (slug) => {
      const { rows } = await query(`SELECT e.id, e.display_name AS name, e.slug, ${EMCEE_THUMB}, ${EMCEE_PHOTO} FROM emcees e WHERE e.slug = $1`, [slug]);
      if (!rows.length) throw new HttpError(404, 'Emcee not found');
      const battles = (await query(
        `SELECT ${BATTLE_FIELDS}, me.side AS my_side ${BATTLE_FROM}
         JOIN battle_participants me ON me.battle_id = b.id AND me.emcee_id = $1
         WHERE b.status = 'published' ORDER BY b.battle_date DESC NULLS LAST, b.id DESC`, [rows[0].id])).rows;
      if (!battles.length) throw new HttpError(404, 'Emcee not found');
      for (const b of battles) b.result = b.winner_side ? (b.winner_side === b.my_side ? 'W' : 'L') : null;
      const counted = battles.filter((b) => b.result && b.format === '1v1');
      const wins = counted.filter((b) => b.result === 'W').length;
      const dated = battles.filter((b) => b.battle_date).map((b) => b.battle_date);
      const leagues = [...new Map(battles.filter((b) => b.league).map((b) => [b.league_slug, { name: b.league, slug: b.league_slug }])).values()];
      return {
        ...rows[0],
        battles,
        stats: {
          battles: battles.length,
          views: battles.reduce((sum, b) => sum + Number(b.view_count ?? 0), 0),
          record: counted.length ? { wins, losses: counted.length - wins } : null,
          first: dated.at(-1) ?? null,
          last: dated[0] ?? null,
          leagues,
        },
      };
    }));
    const [a, b] = people;

    const sideOf = (battle, slug) => battle.sides.find((s) => s.members.some((m) => m.slug === slug));
    const meetings = a.battles.filter((x) => {
      const mine = sideOf(x, a.slug);
      const theirs = sideOf(x, b.slug);
      return theirs && mine !== theirs;
    });
    const teammates = a.battles.filter((x) => sideOf(x, b.slug) === sideOf(x, a.slug)).length;

    // Opponents each has faced, keyed by slug: [{ battle id, result, date }].
    const opponentsOf = (p) => {
      const map = new Map();
      for (const x of p.battles) {
        const mine = sideOf(x, p.slug);
        for (const s of x.sides) {
          if (s === mine) continue;
          for (const m of s.members) {
            if (m.slug === a.slug || m.slug === b.slug) continue;
            if (!map.has(m.slug)) map.set(m.slug, { name: m.name, slug: m.slug, battles: [] });
            map.get(m.slug).battles.push({ id: x.id, result: x.format === '1v1' ? x.result : null, date: x.battle_date });
          }
        }
      }
      return map;
    };
    const oa = opponentsOf(a);
    const ob = opponentsOf(b);
    const common = [...oa.keys()].filter((k) => ob.has(k))
      .map((k) => ({ name: oa.get(k).name, slug: k, a: oa.get(k).battles, b: ob.get(k).battles }))
      .sort((x, y) => (y.a.length + y.b.length) - (x.a.length + x.b.length) || x.name.localeCompare(y.name))
      .slice(0, 20);

    const strip = ({ id, battles, ...p }) => p;
    res.json({ a: strip(a), b: strip(b), meetings, teammates, common, on_record: await onRecordTogether(a.id, b.id) });
  });

  return r;
}
