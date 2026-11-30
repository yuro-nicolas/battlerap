// Read-only API for the public site. Only approved, published battles are visible.
import { Router } from 'express';
import { query } from '../src/db.js';
import { HttpError } from './services.js';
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
  v.youtube_video_id, v.thumbnail_url,
  l.name AS league, l.slug AS league_slug,
  ${SIDES} AS sides`;

const BATTLE_FROM = `
  FROM battles b
  LEFT JOIN videos v ON v.id = b.video_id
  LEFT JOIN leagues l ON l.id = b.league_id`;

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

export function publicRouter() {
  const r = Router();

  r.get('/home', async (req, res) => {
    const [stats, latest, top, leagues, rows] = await Promise.all([
      query(`SELECT
               (SELECT count(*)::int FROM battles WHERE status = 'published') AS battles,
               (SELECT count(DISTINCT bp.emcee_id)::int FROM battle_participants bp
                  JOIN battles b ON b.id = bp.battle_id AND b.status = 'published') AS emcees,
               (SELECT count(DISTINCT league_id)::int FROM battles WHERE status = 'published') AS leagues`),
      query(`SELECT ${BATTLE_FIELDS} ${BATTLE_FROM} WHERE b.status = 'published'
             ORDER BY b.battle_date DESC NULLS LAST, b.id DESC LIMIT 16`),
      query(`SELECT e.display_name AS name, e.slug, count(*)::int AS battles, ${EMCEE_THUMB}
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
    ]);
    const byLeague = leagues.rows.map((l) => ({
      ...l,
      items: rows.rows.filter((b) => b.league_slug === l.slug).map(({ rn, ...b }) => b),
    }));
    res.json({ stats: stats.rows[0], latest: latest.rows, topEmcees: top.rows, leagues: leagues.rows, leagueRows: byLeague });
  });

  r.get('/battles', async (req, res) => {
    const page = pageOf(req.query);
    const params = [];
    const where = [`b.status = 'published'`];
    if (req.query.league) {
      params.push(String(req.query.league));
      where.push(`l.slug = $${params.length}`);
    }
    if (req.query.year && /^\d{4}$/.test(req.query.year)) {
      params.push(Number(req.query.year));
      where.push(`extract(year FROM b.battle_date) = $${params.length}`);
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
         ORDER BY b.battle_date DESC NULLS LAST, b.id DESC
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
      `SELECT ${BATTLE_FIELDS}, b.result_source_url, v.title AS video_title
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

  r.get('/emcees', async (req, res) => {
    const page = pageOf(req.query);
    const sort = req.query.sort === 'name' ? 'e.display_name' : 'battles DESC, e.display_name';
    const params = [];
    let filter = '';
    if (req.query.q) {
      params.push(`%${String(req.query.q).trim()}%`);
      filter = `AND EXISTS (SELECT 1 FROM emcee_aliases a WHERE a.emcee_id = e.id AND a.alias ILIKE $1)`;
    }
    params.push(60, (page - 1) * 60);
    const { rows } = await query(
      `SELECT e.display_name AS name, e.slug, count(*)::int AS battles,
              max(b.battle_date) AS last_battle, ${EMCEE_THUMB}, count(*) OVER()::int AS total
       FROM emcees e
       JOIN battle_participants bp ON bp.emcee_id = e.id
       JOIN battles b ON b.id = bp.battle_id AND b.status = 'published'
       WHERE true ${filter}
       GROUP BY e.id
       ORDER BY ${sort}
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    res.json({ items: rows.map(({ total, ...e }) => e), total: rows[0]?.total ?? 0, page, pageSize: 60 });
  });

  r.get('/emcees/:slug', async (req, res) => {
    const { rows } = await query(
      `SELECT e.id, e.display_name AS name, e.slug, e.hometown, e.active_since,
              (SELECT array_agg(a.alias ORDER BY a.alias) FROM emcee_aliases a
                WHERE a.emcee_id = e.id AND a.alias <> e.display_name) AS aliases
       FROM emcees e WHERE e.slug = $1`,
      [req.params.slug],
    );
    if (!rows.length) throw new HttpError(404, 'Emcee not found');
    const emcee = rows[0];

    const [battles, opponents] = await Promise.all([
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
    ]);
    if (!battles.rows.length) throw new HttpError(404, 'Emcee not found');

    const list = battles.rows;
    const leagueCounts = {};
    for (const b of list) if (b.league) leagueCounts[b.league_slug] = { name: b.league, slug: b.league_slug, battles: (leagueCounts[b.league_slug]?.battles ?? 0) + 1 };
    const dated = list.filter((b) => b.battle_date).map((b) => b.battle_date);
    // Results only count when a source backs them (see the result_needs_source constraint).
    const decided = list.filter((b) => b.winner_side);
    const wins = decided.filter((b) => b.winner_side === b.my_side).length;

    res.json({
      ...emcee,
      id: undefined,
      battles: list,
      stats: {
        battles: list.length,
        first: dated.length ? dated.at(-1) : null,
        last: dated.length ? dated[0] : null,
        leagues: Object.values(leagueCounts).sort((a, b) => b.battles - a.battles),
        record: decided.length ? { wins, losses: decided.length - wins } : null,
      },
      opponents: opponents.rows,
    });
  });

  r.get('/leagues', async (req, res) => {
    const { rows } = await query(
      `SELECT l.name, l.slug, l.region, l.city,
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

  r.get('/leagues/:slug', async (req, res) => {
    const { rows } = await query(
      `SELECT l.id, l.name, l.slug, l.region, l.city, l.description, l.banner_url, l.tournament_name, l.founded_year,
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

    // Team champions are written "A & B". Each member links to their profile when one exists
    // under that name or any alias, and the card uses the first linked member's latest battle.
    const split = (name) => name.split(/\s*&\s*/).map((m) => m.trim()).filter(Boolean);
    const norms = [...new Set(champions.rows.flatMap((c) => split(c.champion_name).map(normalizeAlias)))];
    const profiles = norms.length ? (await query(
      `SELECT DISTINCT ON (a.normalized_alias) a.normalized_alias, e.slug,
              v.youtube_video_id, v.thumbnail_url
       FROM emcee_aliases a
       JOIN emcees e ON e.id = a.emcee_id
       -- Only profiles with a visible battle: their page would be empty otherwise.
       JOIN battle_participants bp ON bp.emcee_id = e.id
       JOIN battles b ON b.id = bp.battle_id AND b.status = 'published'
       LEFT JOIN videos v ON v.id = b.video_id
       WHERE a.normalized_alias = ANY($1)
       ORDER BY a.normalized_alias, b.battle_date DESC NULLS LAST`,
      [norms],
    )).rows : [];
    const byNorm = new Map(profiles.map((p) => [p.normalized_alias, p]));

    // One group per series, in the order the series first appear in the editor.
    const groups = new Map();
    for (const c of [...champions.rows].sort((a, b) => a.position - b.position)) {
      if (!groups.has(c.series)) groups.set(c.series, []);
    }
    for (const c of champions.rows) {
      const members = split(c.champion_name).map((name) => {
        const p = byNorm.get(normalizeAlias(name));
        return { name, slug: p?.slug ?? null };
      });
      const withCover = split(c.champion_name).map((name) => byNorm.get(normalizeAlias(name))).find((p) => p?.youtube_video_id || p?.thumbnail_url);
      groups.get(c.series).push({
        year: c.year,
        event: c.event,
        champion_name: c.champion_name,
        members,
        cover: withCover ? { youtube_video_id: withCover.youtube_video_id, thumbnail_url: withCover.thumbnail_url } : null,
      });
    }

    res.json({
      ...league,
      id: undefined,
      champions: [...groups.entries()].map(([series, items]) => ({ series, items })),
      cover: cover.rows[0] ?? null,
    });
  });

  r.get('/search', async (req, res) => {
    const q = String(req.query.q ?? '').trim();
    if (q.length < 2) return res.json({ emcees: [], battles: [] });
    const like = `%${q}%`;
    const [emcees, battles] = await Promise.all([
      query(
        `SELECT e.display_name AS name, e.slug, count(bp.battle_id)::int AS battles, ${EMCEE_THUMB}
         FROM emcees e
         JOIN battle_participants bp ON bp.emcee_id = e.id
         JOIN battles b ON b.id = bp.battle_id AND b.status = 'published'
         WHERE EXISTS (SELECT 1 FROM emcee_aliases a WHERE a.emcee_id = e.id AND a.alias ILIKE $1)
         GROUP BY e.id
         ORDER BY (lower(e.display_name) = lower($2)) DESC, battles DESC LIMIT 8`,
        [like, q],
      ),
      query(
        `SELECT ${BATTLE_FIELDS} ${BATTLE_FROM}
         WHERE b.status = 'published' AND (b.title ILIKE $1 OR EXISTS (
           SELECT 1 FROM battle_participants bp JOIN emcee_aliases a ON a.emcee_id = bp.emcee_id
           WHERE bp.battle_id = b.id AND a.alias ILIKE $1))
         ORDER BY b.battle_date DESC NULLS LAST LIMIT 12`,
        [like],
      ),
    ]);
    res.json({ emcees: emcees.rows, battles: battles.rows });
  });

  return r;
}
