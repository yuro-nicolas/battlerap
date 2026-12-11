// Events and the map: public pages.
import { Router } from 'express';
import { query } from '../src/db.js';
import { normalizeAlias } from '../src/parser.js';
import { findPlace } from '../src/places.js';
import { HttpError, many } from './services.js';

const TODAY = `(now() AT TIME ZONE 'Asia/Manila')::date`;

const EVENT_FIELDS = `
  ev.id, ev.slug, ev.name, ev.date, ev.start_time, ev.venue, ev.city, ev.lat, ev.lng,
  ev.source_url, ev.poster_url, ev.notes, ev.card, l.name AS league, l.slug AS league_slug,
  ev.date >= ${TODAY} AS upcoming`;

/**
 * Finds the uploaded battle for each matchup on a card: same emcees (by any spelling they're known
 * by), same league if the event has one, uploaded from 3 days before the show to 8 months after.
 */
export async function matchCard(event) {
  const card = event.card || [];
  const names = [...new Set(card.flatMap((m) => m.sides.flat()).map(normalizeAlias).filter(Boolean))];
  if (!names.length) return card.map((m) => ({ ...m, battle: null }));
  const aliases = await query('SELECT normalized_alias, emcee_id FROM emcee_aliases WHERE normalized_alias = ANY($1)', [names]);
  const idOf = new Map(aliases.rows.map((a) => [a.normalized_alias, a.emcee_id]));
  const ids = [...new Set(aliases.rows.map((a) => a.emcee_id))];

  const { rows: candidates } = ids.length ? await query(
    `SELECT b.id, b.battle_date, b.winner_side, v.youtube_video_id, v.thumbnail_url,
            array_agg(bp.emcee_id ORDER BY bp.emcee_id) AS emcees
     FROM battles b JOIN battle_participants bp ON bp.battle_id = b.id LEFT JOIN videos v ON v.id = b.video_id
     WHERE b.status = 'published'
       AND ($2::int IS NULL OR b.league_id = $2)
       AND b.battle_date BETWEEN $3::date - 3 AND $3::date + 240
       AND EXISTS (SELECT 1 FROM battle_participants x WHERE x.battle_id = b.id AND x.emcee_id = ANY($1))
     GROUP BY b.id, v.id`,
    [ids, event.league_id ?? null, event.date],
  ) : { rows: [] };

  const used = new Set();
  return card.map((m) => {
    const want = m.sides.flat().map((n) => idOf.get(normalizeAlias(n)));
    if (want.some((x) => x == null)) return { ...m, battle: null };
    const key = [...want].sort((a, b) => a - b).join(',');
    const hit = candidates
      .filter((c) => !used.has(c.id) && c.emcees.join(',') === key)
      .sort((a, b) => Math.abs(new Date(a.battle_date) - new Date(event.date)) - Math.abs(new Date(b.battle_date) - new Date(event.date)))[0];
    if (!hit) return { ...m, battle: null };
    used.add(hit.id);
    return { ...m, battle: { id: hit.id, youtube_video_id: hit.youtube_video_id, thumbnail_url: hit.thumbnail_url } };
  });
}

const summary = (e) => ({
  slug: e.slug, name: e.name, date: e.date, start_time: e.start_time, venue: e.venue, city: e.city,
  league: e.league, league_slug: e.league_slug, upcoming: e.upcoming,
  matchups: (e.card || []).length,
  headline: (e.card || []).slice(0, 2).map((m) => m.sides.map((s) => s.join(' & ')).join(' vs ')),
});

export function eventsRouter() {
  const r = Router();

  r.get('/events', async (req, res) => {
    const params = [];
    let where = 'TRUE';
    const leagues = many(req.query.league);
    if (leagues.length) { params.push(leagues); where = `l.slug = ANY($1::text[])`; }
    const { rows } = await query(
      `SELECT ${EVENT_FIELDS} FROM events ev LEFT JOIN leagues l ON l.id = ev.league_id WHERE ${where}
       ORDER BY ev.date DESC, ev.id DESC LIMIT 500`, params);
    res.json({
      upcoming: rows.filter((e) => e.upcoming).reverse().map(summary),
      past: rows.filter((e) => !e.upcoming).map(summary),
    });
  });

  r.get('/events/:slug', async (req, res) => {
    const { rows } = await query(
      `SELECT ${EVENT_FIELDS}, ev.league_id FROM events ev LEFT JOIN leagues l ON l.id = ev.league_id WHERE ev.slug = $1`,
      [req.params.slug]);
    if (!rows.length) throw new HttpError(404, 'Event not found');
    const e = rows[0];
    const card = await matchCard(e);
    // Link names to emcee pages where we know them.
    const names = [...new Set(card.flatMap((m) => m.sides.flat()).map(normalizeAlias))];
    const known = names.length ? (await query(
      `SELECT a.normalized_alias, e.slug, e.display_name FROM emcee_aliases a JOIN emcees e ON e.id = a.emcee_id
       WHERE a.normalized_alias = ANY($1) AND EXISTS (
         SELECT 1 FROM battle_participants bp JOIN battles b ON b.id = bp.battle_id AND b.status = 'published' WHERE bp.emcee_id = e.id)`,
      [names])).rows : [];
    const bySlug = new Map(known.map((k) => [k.normalized_alias, k]));
    const { league_id: _l, lat, lng, ...rest } = e;
    res.json({
      ...rest,
      place: lat != null ? { lat, lng } : null,
      card: card.map((m) => ({
        battle: m.battle,
        sides: m.sides.map((side) => side.map((n) => {
          const k = bySlug.get(normalizeAlias(n));
          return { name: k?.display_name ?? n, slug: k?.slug ?? null };
        })),
      })),
    });
  });

  // Every place with leagues or events, for the map.
  r.get('/map', async (req, res) => {
    const [leagues, events] = await Promise.all([
      query(`SELECT l.name, l.slug, l.city, l.lat, l.lng, count(b.id)::int AS battles
             FROM leagues l LEFT JOIN battles b ON b.league_id = l.id AND b.status = 'published'
             WHERE l.city IS NOT NULL OR l.lat IS NOT NULL GROUP BY l.id`),
      query(`SELECT ev.slug, ev.name, ev.date, ev.city, ev.venue, ev.lat, ev.lng, l.name AS league, ev.date >= ${TODAY} AS upcoming
             FROM events ev LEFT JOIN leagues l ON l.id = ev.league_id
             WHERE ev.city IS NOT NULL OR ev.lat IS NOT NULL ORDER BY ev.date DESC`),
    ]);
    const places = new Map();
    const add = (row, kind, item) => {
      const spot = row.lat != null ? { lat: row.lat, lng: row.lng, name: row.city } : findPlace(row.city);
      if (!spot) return;
      const k = `${spot.lat.toFixed(2)},${spot.lng.toFixed(2)}`;
      if (!places.has(k)) places.set(k, { name: spot.name || row.city, lat: spot.lat, lng: spot.lng, leagues: [], upcoming: [], past: [] });
      places.get(k)[kind].push(item);
    };
    for (const l of leagues.rows) add(l, 'leagues', { name: l.name, slug: l.slug, battles: l.battles });
    for (const e of events.rows) {
      add(e, e.upcoming ? 'upcoming' : 'past', { name: e.name, slug: e.slug, date: e.date, venue: e.venue, league: e.league });
    }
    for (const p of places.values()) p.upcoming.reverse();
    res.json([...places.values()].sort((a, b) => b.upcoming.length - a.upcoming.length || (b.leagues.length + b.past.length) - (a.leagues.length + a.past.length)));
  });

  return r;
}

/** The next few events, for the home page. */
export async function upcomingEvents(limit = 8) {
  const { rows } = await query(
    `SELECT ${EVENT_FIELDS} FROM events ev LEFT JOIN leagues l ON l.id = ev.league_id
     WHERE ev.date >= ${TODAY} ORDER BY ev.date, ev.id LIMIT $1`, [limit]);
  return rows.map(summary);
}
