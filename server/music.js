// Music: crews, groups and labels, their members, and releases with tracks.
import express, { Router } from 'express';
import { query } from '../src/db.js';
import { normalizeAlias } from '../src/parser.js';
import { findPlace } from '../src/places.js';
import { parseVideoId } from '../src/youtube.js';
import { HttpError, tx, slugify, imageType } from './services.js';
import { musicbrainzRouter } from './musicbrainz.js';

export const CREW_LINKS = ['facebook', 'instagram', 'youtube', 'spotify'];
const KINDS = ['crew', 'group', 'label'];
const RELEASE_KINDS = ['album', 'ep', 'single', 'mixtape'];

/** "Loonie feat. Abra & Ron Henley" → ['Loonie', 'Abra', 'Ron Henley']. */
export function splitCredits(text) {
  return String(text ?? '')
    .split(/\s*(?:,|&|\/|\s+x\s+|\bfeat\.?|\bft\.?|\bfeaturing\b|\bwith\b)\s*/i)
    .map((s) => s.trim())
    .filter(Boolean);
}
const keysOf = (...texts) => [...new Set(texts.flatMap(splitCredits).map(normalizeAlias).filter(Boolean))];

/** open.spotify.com/(intl-xx/)album|track|playlist/ID or spotify:album:ID → canonical https link; null if not Spotify. */
export function spotifyLink(input) {
  const s = String(input ?? '').trim();
  if (!s) return null;
  const m = s.match(/^spotify:(album|track|playlist):([A-Za-z0-9]{10,32})$/)
    || s.match(/^https?:\/\/open\.spotify\.com\/(?:intl-[a-z-]+\/)?(album|track|playlist)\/([A-Za-z0-9]{10,32})/);
  return m ? `https://open.spotify.com/${m[1]}/${m[2]}` : undefined;
}

const text = (v, max) => {
  const s = String(v ?? '').trim();
  if (s.length > max) throw new HttpError(400, `Keep it under ${max} characters`);
  return s || null;
};
const year = (v, label) => {
  if (v === '' || v == null) return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1970 || n > new Date().getFullYear() + 1) throw new HttpError(400, `${label} should be a year like 2012`);
  return n;
};
const https = (v, label) => {
  const s = text(v, 300);
  if (s && !/^https:\/\/\S+$/.test(s)) throw new HttpError(400, `The ${label} link must start with https://`);
  return s;
};

async function audit(client, action, entity, id, after) {
  await client.query('INSERT INTO audit_log (action, entity, entity_id, after_json) VALUES ($1, $2, $3, $4)', [action, entity, id, after ?? null]);
}

async function uniqueSlug(client, table, base, id) {
  let slug = base || 'untitled';
  for (let i = 2; (await client.query(`SELECT 1 FROM ${table} WHERE slug = $1 AND id IS DISTINCT FROM $2`, [slug, id])).rows.length; i += 1) slug = `${base}-${i}`;
  return slug;
}

/** Creates (id = null) or updates a crew and its whole member list. */
export async function saveCrew(client, crewId, input) {
  const name = text(input.name, 80);
  if (!name) throw new HttpError(400, 'Give the crew a name');
  const kind = KINDS.includes(input.kind) ? input.kind : 'crew';
  const town = text(input.hometown, 120);
  const place = town ? findPlace(town) ?? { name: town.split(',')[0].trim(), province: town.split(',')[1]?.trim() || null, lat: null, lng: null } : null;
  const links = {};
  for (const k of CREW_LINKS) {
    const v = https(input.links?.[k], k[0].toUpperCase() + k.slice(1));
    if (v) links[k] = v;
  }
  const members = (Array.isArray(input.members) ? input.members : [])
    .map((m) => ({ name: text(m.name, 80), role: text(m.role, 60), since: year(m.since, 'Since'), until: year(m.until, 'Until') }))
    .filter((m) => m.name);
  if (members.length > 80) throw new HttpError(400, 'A crew can have at most 80 members listed');
  for (const m of members) if (m.since && m.until && m.until < m.since) throw new HttpError(400, `${m.name}: "until" comes before "since"`);

  const fields = [name, kind, year(input.founded_year, 'Founded'), place?.name ?? null, place?.province ?? null, place?.lat ?? null, place?.lng ?? null,
    text(input.description, 3000), links];
  let id = crewId;
  if (id) {
    const { rowCount } = await client.query(
      `UPDATE crews SET name = $2, kind = $3, founded_year = $4, hometown = $5, region = $6, lat = $7, lng = $8, description = $9, links = $10 WHERE id = $1`,
      [id, ...fields]);
    if (!rowCount) throw new HttpError(404, 'Crew not found');
  } else {
    const slug = await uniqueSlug(client, 'crews', slugify(name), null);
    ({ rows: [{ id }] } = await client.query(
      `INSERT INTO crews (name, kind, founded_year, hometown, region, lat, lng, description, links, slug)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`, [...fields, slug]));
  }
  await client.query('DELETE FROM crew_members WHERE crew_id = $1', [id]);
  for (const [i, m] of members.entries()) {
    await client.query(
      'INSERT INTO crew_members (crew_id, name, name_key, role, since, until, position) VALUES ($1, $2, $3, $4, $5, $6, $7)',
      [id, m.name, normalizeAlias(m.name), m.role, m.since, m.until, i]);
  }
  await audit(client, crewId ? 'edit_crew' : 'add_crew', 'crew', id, { name, members: members.length });
  const { rows: [crew] } = await client.query('SELECT id, slug FROM crews WHERE id = $1', [id]);
  return crew;
}

/** Creates (id = null) or updates a release and its whole tracklist. */
export async function saveRelease(client, releaseId, input) {
  const title = text(input.title, 160);
  if (!title) throw new HttpError(400, 'Give the release a title');
  const artist = text(input.artist, 200);
  if (!artist) throw new HttpError(400, 'Who is it by? Write the artist or crew');
  const kind = RELEASE_KINDS.includes(input.kind) ? input.kind : 'album';
  const spotify = spotifyLink(input.spotify_url);
  if (spotify === undefined) throw new HttpError(400, 'That Spotify link isn’t an album, track or playlist link');
  const yt = text(input.youtube_url, 300);
  if (yt && !/^https:\/\/(www\.|m\.|music\.)?(youtube\.com|youtu\.be)\//.test(yt)) throw new HttpError(400, 'The YouTube link must be a youtube.com or youtu.be link');
  const cover = https(input.cover_url, 'cover');

  const tracks = [];
  for (const [i, t] of (Array.isArray(input.tracks) ? input.tracks : []).entries()) {
    const tTitle = text(t.title, 160);
    if (!tTitle) continue;
    const tSpotify = spotifyLink(t.spotify_url);
    if (tSpotify === undefined || (tSpotify && !tSpotify.includes('/track/'))) throw new HttpError(400, `Track ${i + 1}: use a Spotify track link`);
    const ytId = t.youtube_url ? parseVideoId(t.youtube_url) : null;
    if (t.youtube_url && !ytId) throw new HttpError(400, `Track ${i + 1}: that YouTube link isn’t a video`);
    const lengthMs = Number(t.length_ms);
    tracks.push({
      title: tTitle, artist: text(t.artist, 200), producer: text(t.producer, 200), spotify: tSpotify, youtube: ytId,
      length: Number.isInteger(lengthMs) && lengthMs > 0 && lengthMs < 3600000 ? lengthMs : null,
      auto: Boolean(ytId) && t.youtube_auto === true, // stays "found automatically" until someone changes the link
      // When YouTube was last searched for it, so saving doesn't make the hourly job search again.
      checked: !ytId && t.youtube_checked_at && !Number.isNaN(Date.parse(t.youtube_checked_at)) ? new Date(t.youtube_checked_at) : null,
    });
  }
  if (tracks.length > 60) throw new HttpError(400, 'A release can have at most 60 tracks');

  const fields = [title, kind, year(input.year, 'Year'), artist, keysOf(artist), spotify, yt, cover, text(input.notes, 2000)];
  let id = releaseId;
  if (id) {
    const { rowCount } = await client.query(
      `UPDATE releases SET title = $2, kind = $3, year = $4, artist = $5, artist_keys = $6, spotify_url = $7, youtube_url = $8, cover_url = $9, notes = $10 WHERE id = $1`,
      [id, ...fields]);
    if (!rowCount) throw new HttpError(404, 'Release not found');
  } else {
    const slug = await uniqueSlug(client, 'releases', slugify(`${artist.split(/\s*(?:,|&|feat)/i)[0]} ${title}`), null);
    ({ rows: [{ id }] } = await client.query(
      `INSERT INTO releases (title, kind, year, artist, artist_keys, spotify_url, youtube_url, cover_url, notes, slug)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`, [...fields, slug]));
  }
  await client.query('DELETE FROM tracks WHERE release_id = $1', [id]);
  for (const [i, t] of tracks.entries()) {
    await client.query(
      `INSERT INTO tracks (release_id, position, title, artist, artist_keys, spotify_url, youtube_id, length_ms, youtube_auto, youtube_checked_at, producer)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [id, i + 1, t.title, t.artist, keysOf(t.artist ?? ''), t.spotify, t.youtube, t.length, t.auto, t.checked, t.producer]);
  }
  await audit(client, releaseId ? 'edit_release' : 'add_release', 'release', id, { title, artist, tracks: tracks.length });
  const { rows: [r] } = await client.query('SELECT id, slug FROM releases WHERE id = $1', [id]);
  return r;
}

const OWNERS = { crew: ['crews', 'image_version'], release: ['releases', 'cover_version'] };

async function saveImage(client, kind, id, buffer) {
  const mime = imageType(buffer);
  const [table, col] = OWNERS[kind];
  const { rows } = await client.query(`UPDATE ${table} SET ${col} = ${col} + 1 WHERE id = $1 RETURNING ${col} AS v, slug`, [id]);
  if (!rows.length) throw new HttpError(404, 'Not found');
  await client.query(
    `INSERT INTO images (owner, mime, image) VALUES ($1, $2, $3)
     ON CONFLICT (owner) DO UPDATE SET mime = EXCLUDED.mime, image = EXCLUDED.image, updated_at = now()`,
    [`${kind}:${id}`, mime, buffer]);
  await audit(client, `set_${kind}_image`, kind, id, { bytes: buffer.length });
  return { url: `/media/${table}/${rows[0].slug}?v=${rows[0].v}` };
}

async function removeImage(client, kind, id) {
  const [table, col] = OWNERS[kind];
  await client.query('DELETE FROM images WHERE owner = $1', [`${kind}:${id}`]);
  await client.query(`UPDATE ${table} SET ${col} = 0 WHERE id = $1`, [id]);
}

/** Title and cover of a Spotify link, through Spotify's public oEmbed endpoint. */
export async function spotifyInfo(url) {
  const link = spotifyLink(url);
  if (!link) throw new HttpError(400, 'Paste a Spotify album, track or playlist link');
  const base = process.env.SPOTIFY_OEMBED_BASE || 'https://open.spotify.com';
  const res = await fetch(`${base}/oembed?url=${encodeURIComponent(link)}`).catch(() => null);
  if (!res?.ok) throw new HttpError(502, 'Spotify didn’t answer. Fill it in by hand, or try again later');
  const data = await res.json();
  return { title: data.title ?? null, cover_url: /^https:\/\//.test(data.thumbnail_url ?? '') ? data.thumbnail_url : null, spotify_url: link };
}

// SQL for a release's cover address: uploaded cover, else Spotify's, else the first track's YouTube thumbnail.
const COVER = `coalesce(
  CASE WHEN r.cover_version > 0 THEN '/media/releases/' || r.slug || '?v=' || r.cover_version END,
  r.cover_url,
  (SELECT 'https://i.ytimg.com/vi/' || t.youtube_id || '/hqdefault.jpg' FROM tracks t WHERE t.release_id = r.id AND t.youtube_id IS NOT NULL ORDER BY t.position LIMIT 1),
  CASE WHEN r.youtube_url IS NOT NULL THEN NULL END
) AS cover`;
const RELEASE_CARD = `r.id, r.slug, r.title, r.kind, r.year, r.artist, r.spotify_url, ${COVER},
  (SELECT count(*)::int FROM tracks t WHERE t.release_id = r.id) AS track_count,
  (SELECT count(*)::int FROM tracks t WHERE t.release_id = r.id AND (t.spotify_url IS NOT NULL OR t.youtube_id IS NOT NULL)) AS playable`;
const CREW_IMAGE = `CASE WHEN c.image_version > 0 THEN '/media/crews/' || c.slug || '?v=' || c.image_version END AS image_url`;

/** Turns credited names into links: emcee pages (by any known spelling) or crew pages. */
async function linker(names) {
  const keys = [...new Set(names.map(normalizeAlias).filter(Boolean))];
  if (!keys.length) return () => null;
  const [emcees, crews] = await Promise.all([
    query(`SELECT a.normalized_alias AS k, e.slug, e.display_name AS name,
                  CASE WHEN e.photo_version > 0 THEN '/media/emcees/' || e.slug || '?v=' || e.photo_version END AS photo_url
           FROM emcee_aliases a JOIN emcees e ON e.id = a.emcee_id WHERE a.normalized_alias = ANY($1)`, [keys]),
    query(`SELECT slug, name FROM crews WHERE regexp_replace(lower(name), '[^a-z0-9]', '', 'g') = ANY($1)`, [keys]),
  ]);
  const map = new Map();
  for (const c of crews.rows) map.set(normalizeAlias(c.name), { type: 'crew', slug: c.slug, name: c.name });
  for (const e of emcees.rows) map.set(e.k, { type: 'emcee', slug: e.slug, name: e.name, photo_url: e.photo_url });
  return (name) => map.get(normalizeAlias(name)) ?? null;
}
const credits = (link, textValue) => splitCredits(textValue).map((name) => ({ name, link: link(name) }));

export function musicRouter() {
  const r = Router();

  r.get('/music', async (req, res) => {
    const [crews, releases] = await Promise.all([
      query(`SELECT c.name, c.slug, c.kind, c.founded_year, c.hometown, c.region, ${CREW_IMAGE},
                    (SELECT count(*)::int FROM crew_members m WHERE m.crew_id = c.id) AS members,
                    (SELECT array_agg(m.name ORDER BY m.position) FROM (SELECT name, position FROM crew_members WHERE crew_id = c.id ORDER BY position LIMIT 4) m) AS some_members
             FROM crews c ORDER BY c.name`),
      query(`SELECT ${RELEASE_CARD} FROM releases r ORDER BY r.year DESC NULLS LAST, r.id DESC LIMIT 500`),
    ]);
    res.json({ crews: crews.rows, releases: releases.rows, rivals: await rivalsOnRecord() });
  });

  r.get('/crews/:slug', async (req, res) => {
    const { rows: [c] } = await query(`SELECT c.*, ${CREW_IMAGE} FROM crews c WHERE c.slug = $1`, [req.params.slug]);
    if (!c) throw new HttpError(404, 'Crew not found');
    const { rows: members } = await query('SELECT name, name_key, role, since, until FROM crew_members WHERE crew_id = $1 ORDER BY position', [c.id]);
    const link = await linker(members.map((m) => m.name));
    const crewKey = normalizeAlias(c.name);
    const memberKeys = members.map((m) => m.name_key);
    // Members' aliases too, so recording names that differ from battle names still count.
    const linkedSlugs = members.map((m) => link(m.name)).filter((l) => l?.type === 'emcee').map((l) => l.slug);
    const aliasKeys = linkedSlugs.length ? (await query(
      `SELECT a.normalized_alias FROM emcee_aliases a JOIN emcees e ON e.id = a.emcee_id WHERE e.slug = ANY($1)`, [linkedSlugs])).rows.map((x) => x.normalized_alias) : [];
    const keys = [...new Set([...memberKeys, ...aliasKeys])];
    const [own, fromMembers] = await Promise.all([
      query(`SELECT ${RELEASE_CARD} FROM releases r WHERE $1 = ANY(r.artist_keys) ORDER BY r.year DESC NULLS LAST, r.id DESC`, [crewKey]),
      keys.length ? query(`SELECT ${RELEASE_CARD} FROM releases r WHERE r.artist_keys && $1 AND NOT ($2 = ANY(r.artist_keys))
                           ORDER BY r.year DESC NULLS LAST, r.id DESC LIMIT 40`, [keys, crewKey]) : { rows: [] },
    ]);
    // Battles stats for linked members, for the member cards.
    const stats = linkedSlugs.length ? (await query(
      `SELECT e.slug, count(DISTINCT b.id)::int AS battles FROM emcees e
       JOIN battle_participants bp ON bp.emcee_id = e.id JOIN battles b ON b.id = bp.battle_id AND b.status = 'published'
       WHERE e.slug = ANY($1) GROUP BY e.slug`, [linkedSlugs])).rows : [];
    const battlesOf = new Map(stats.map((s) => [s.slug, s.battles]));
    const { id, image_version: _v, ...crew } = c;
    res.json({
      ...crew,
      members: members.map(({ name_key: _k, ...m }) => {
        const l = link(m.name);
        return { ...m, emcee: l?.type === 'emcee' ? { ...l, battles: battlesOf.get(l.slug) ?? 0 } : null };
      }),
      releases: own.rows,
      member_releases: fromMembers.rows,
    });
  });

  r.get('/releases/:slug', async (req, res) => {
    const { rows: [rel] } = await query(`SELECT r.*, ${COVER} FROM releases r WHERE r.slug = $1`, [req.params.slug]);
    if (!rel) throw new HttpError(404, 'Release not found');
    const { rows: tracks } = await query('SELECT position, title, artist, spotify_url, youtube_id, producer FROM tracks WHERE release_id = $1 ORDER BY position', [rel.id]);
    const link = await linker([...splitCredits(rel.artist), ...tracks.flatMap((t) => [...splitCredits(t.artist), ...splitCredits(t.producer)])]);
    const { id, artist_keys: _k, cover_version: _v, cover_url: _c, ...rest } = rel;
    // More from the same main artist.
    const more = (await query(
      `SELECT ${RELEASE_CARD} FROM releases r WHERE r.artist_keys && $1 AND r.id <> $2 ORDER BY r.year DESC NULLS LAST LIMIT 12`,
      [rel.artist_keys.slice(0, 1), rel.id])).rows;
    res.json({
      ...rest,
      artists: credits(link, rel.artist),
      tracks: tracks.map((t) => ({ ...t, artists: t.artist ? credits(link, t.artist) : null, producers: t.producer ? credits(link, t.producer) : null })),
      more,
    });
  });

  return r;
}

// Who is credited on each track: the track's own credits plus the release's main artist, matched to
// emcees through every spelling they're known by. Crew credits aren't expanded to every member.
const TRACK_CREDITS = `
  SELECT DISTINCT t.id AS track_id, t.title, t.position, t.spotify_url, t.youtube_id,
         r.id AS release_id, r.slug AS release_slug, r.title AS release_title, r.artist AS release_artist, r.year, a.emcee_id
  FROM tracks t
  JOIN releases r ON r.id = t.release_id
  CROSS JOIN LATERAL unnest(t.artist_keys || r.artist_keys) AS k(key)
  JOIN emcee_aliases a ON a.normalized_alias = k.key`;
const PHOTO = (e) => `CASE WHEN ${e}.photo_version > 0 THEN '/media/emcees/' || ${e}.slug || '?v=' || ${e}.photo_version END`;

/** Emcees this one shares tracks with, and whether they also battled each other. */
export async function workedWith(emceeId) {
  const { rows } = await query(
    `WITH c AS (${TRACK_CREDITS})
     SELECT e.slug, e.display_name AS name, ${PHOTO('e')} AS photo_url,
            count(DISTINCT me.track_id)::int AS tracks, max(me.year) AS last_year,
            (SELECT count(DISTINCT b.id)::int FROM battle_participants p1
             JOIN battle_participants p2 ON p2.battle_id = p1.battle_id AND p2.side <> p1.side
             JOIN battles b ON b.id = p1.battle_id AND b.status = 'published'
             WHERE p1.emcee_id = $1 AND p2.emcee_id = e.id) AS battles,
            (SELECT min(extract(year FROM b.battle_date))::int FROM battle_participants p1
             JOIN battle_participants p2 ON p2.battle_id = p1.battle_id AND p2.side <> p1.side
             JOIN battles b ON b.id = p1.battle_id AND b.status = 'published'
             WHERE p1.emcee_id = $1 AND p2.emcee_id = e.id) AS first_battle_year
     FROM c me JOIN c other ON other.track_id = me.track_id AND other.emcee_id <> me.emcee_id
     JOIN emcees e ON e.id = other.emcee_id
     WHERE me.emcee_id = $1
     GROUP BY e.id ORDER BY tracks DESC, last_year DESC NULLS LAST, e.display_name LIMIT 24`, [emceeId]);
  return rows;
}

/** Tracks two emcees are both credited on. */
export async function onRecordTogether(aId, bId) {
  const { rows } = await query(
    `WITH c AS (${TRACK_CREDITS})
     SELECT DISTINCT x.track_id, x.title, x.position, x.spotify_url, x.youtube_id, x.release_slug, x.release_title, x.release_artist, x.year,
            (SELECT ${COVER.replace(' AS cover', '')} FROM releases r WHERE r.id = x.release_id) AS cover
     FROM c x JOIN c y ON y.track_id = x.track_id
     WHERE x.emcee_id = $1 AND y.emcee_id = $2
     ORDER BY x.year DESC NULLS LAST, x.position`, [aId, bId]);
  return rows.map(({ track_id: _t, ...r }) => r);
}

/** Pairs who battled each other and are also on a track together. */
export async function rivalsOnRecord(limit = 12) {
  const { rows } = await query(
    `WITH c AS (${TRACK_CREDITS}),
     pairs AS (
       SELECT x.emcee_id AS a, y.emcee_id AS b, count(DISTINCT x.track_id)::int AS tracks, max(x.year) AS track_year,
              (array_agg(x.release_slug ORDER BY x.year DESC NULLS LAST))[1] AS release_slug,
              (array_agg(x.title ORDER BY x.year DESC NULLS LAST))[1] AS track_title
       FROM c x JOIN c y ON y.track_id = x.track_id AND x.emcee_id < y.emcee_id
       GROUP BY 1, 2
     ),
     battled AS (
       SELECT pr.a, pr.b, count(DISTINCT bt.id)::int AS battles, min(extract(year FROM bt.battle_date))::int AS battle_year
       FROM pairs pr
       JOIN battle_participants p1 ON p1.emcee_id = pr.a
       JOIN battle_participants p2 ON p2.battle_id = p1.battle_id AND p2.emcee_id = pr.b AND p2.side <> p1.side
       JOIN battles bt ON bt.id = p1.battle_id AND bt.status = 'published'
       GROUP BY 1, 2
     )
     SELECT ea.slug AS a_slug, ea.display_name AS a_name, ${PHOTO('ea')} AS a_photo,
            eb.slug AS b_slug, eb.display_name AS b_name, ${PHOTO('eb')} AS b_photo,
            pairs.tracks, pairs.track_year, pairs.track_title, pairs.release_slug, battled.battles, battled.battle_year
     FROM pairs JOIN battled USING (a, b)
     JOIN emcees ea ON ea.id = pairs.a JOIN emcees eb ON eb.id = pairs.b
     ORDER BY battled.battles + pairs.tracks DESC, pairs.track_year DESC NULLS LAST LIMIT $1`, [limit]);
  return rows;
}

/** Music for an emcee's profile: their releases and tracks they're featured on. */
export async function musicForEmcee(emceeId) {
  const { rows } = await query('SELECT normalized_alias FROM emcee_aliases WHERE emcee_id = $1', [emceeId]);
  const keys = rows.map((x) => x.normalized_alias);
  if (!keys.length) return { releases: [], features: [], crews: [], worked_with: [] };
  const [releases, features, crews] = await Promise.all([
    query(`SELECT ${RELEASE_CARD} FROM releases r WHERE r.artist_keys && $1 ORDER BY r.year DESC NULLS LAST, r.id DESC`, [keys]),
    query(`SELECT t.title, t.position, t.spotify_url, t.youtube_id, t.artist, r.slug AS release_slug, r.title AS release_title, r.artist AS release_artist, r.year, ${COVER}
           FROM tracks t JOIN releases r ON r.id = t.release_id
           WHERE t.artist_keys && $1 AND NOT (r.artist_keys && $1)
           ORDER BY r.year DESC NULLS LAST, t.position LIMIT 40`, [keys]),
    query(`SELECT DISTINCT c.name, c.slug, c.kind, m.role FROM crew_members m JOIN crews c ON c.id = m.crew_id WHERE m.name_key = ANY($1) ORDER BY c.name`, [keys]),
  ]);
  return { releases: releases.rows, features: features.rows, crews: crews.rows, worked_with: await workedWith(emceeId) };
}

export function musicAdminRouter() {
  const r = Router();
  const id = (v) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, 'Bad id');
    return n;
  };

  r.get('/crews', async (req, res) => {
    const { rows } = await query(`SELECT c.id, c.name, c.slug, c.kind, c.founded_year, ${CREW_IMAGE},
                                         (SELECT count(*)::int FROM crew_members m WHERE m.crew_id = c.id) AS members
                                  FROM crews c ORDER BY c.name`);
    res.json(rows);
  });
  r.get('/crews/:id', async (req, res) => {
    const { rows: [c] } = await query(`SELECT c.*, ${CREW_IMAGE} FROM crews c WHERE c.id = $1`, [id(req.params.id)]);
    if (!c) throw new HttpError(404, 'Crew not found');
    const { rows: members } = await query('SELECT name, role, since, until FROM crew_members WHERE crew_id = $1 ORDER BY position', [c.id]);
    res.json({ ...c, members });
  });
  r.post('/crews', async (req, res) => res.status(201).json(await tx((c) => saveCrew(c, null, req.body ?? {}))));
  r.put('/crews/:id', async (req, res) => res.json(await tx((c) => saveCrew(c, id(req.params.id), req.body ?? {}))));
  r.delete('/crews/:id', async (req, res) => {
    await tx(async (c) => {
      const cid = id(req.params.id);
      const { rowCount } = await c.query('DELETE FROM crews WHERE id = $1', [cid]);
      if (!rowCount) throw new HttpError(404, 'Crew not found');
      await c.query('DELETE FROM images WHERE owner = $1', [`crew:${cid}`]);
      await audit(c, 'delete_crew', 'crew', cid);
    });
    res.json({ ok: true });
  });

  r.get('/releases', async (req, res) => {
    const { rows } = await query(`SELECT ${RELEASE_CARD} FROM releases r ORDER BY r.year DESC NULLS LAST, r.id DESC`);
    res.json(rows);
  });
  r.get('/releases/:id', async (req, res) => {
    const { rows: [rel] } = await query(`SELECT r.*, ${COVER},
                                           CASE WHEN r.cover_version > 0 THEN '/media/releases/' || r.slug || '?v=' || r.cover_version END AS uploaded_cover
                                         FROM releases r WHERE r.id = $1`, [id(req.params.id)]);
    if (!rel) throw new HttpError(404, 'Release not found');
    const { rows: tracks } = await query(
      'SELECT title, artist, producer, spotify_url, youtube_id, length_ms, youtube_auto, youtube_checked_at FROM tracks WHERE release_id = $1 ORDER BY position', [rel.id]);
    res.json({ ...rel, tracks: tracks.map((t) => ({ ...t, youtube_url: t.youtube_id ? `https://www.youtube.com/watch?v=${t.youtube_id}` : '' })) });
  });
  r.post('/releases', async (req, res) => res.status(201).json(await tx((c) => saveRelease(c, null, req.body ?? {}))));
  r.put('/releases/:id', async (req, res) => res.json(await tx((c) => saveRelease(c, id(req.params.id), req.body ?? {}))));
  r.delete('/releases/:id', async (req, res) => {
    await tx(async (c) => {
      const rid = id(req.params.id);
      const { rows: gone } = await c.query('DELETE FROM releases WHERE id = $1 RETURNING title, artist', [rid]);
      if (!gone.length) throw new HttpError(404, 'Release not found');
      await c.query('DELETE FROM images WHERE owner = $1', [`release:${rid}`]);
      await audit(c, 'delete_release', 'release', rid, gone[0]); // remembered, so it isn't added again automatically
    });
    res.json({ ok: true });
  });
  r.get('/spotify-info', async (req, res) => res.json(await spotifyInfo(req.query.url)));
  // Look up YouTube videos for this release's tracks that have none (uses daily search budget).
  r.post('/releases/:id/match-youtube', async (req, res) => {
    if (!process.env.YOUTUBE_API_KEY) throw new HttpError(400, 'YOUTUBE_API_KEY is not set, so YouTube can’t be searched.');
    const { matchTracks } = await import('../src/ytmatch.js');
    res.json(await matchTracks({ releaseId: id(req.params.id), limit: 40, force: true }));
  });
  r.get('/youtube-budget', async (req, res) => {
    const { dailyBudget, unitsUsedToday } = await import('../src/ytmatch.js');
    const used = await unitsUsedToday();
    res.json({ budget: dailyBudget(), used, searchesLeft: Math.max(0, Math.floor((dailyBudget() - used) / 101)) });
  });
  r.use('/mb', musicbrainzRouter());

  const raw = express.raw({ type: ['image/webp', 'image/jpeg', 'image/png'], limit: '1100kb' });
  r.put('/crews/:id/image', raw, async (req, res) => res.json(await tx((c) => saveImage(c, 'crew', id(req.params.id), req.body))));
  r.delete('/crews/:id/image', async (req, res) => { await tx((c) => removeImage(c, 'crew', id(req.params.id))); res.json({ ok: true }); });
  r.put('/releases/:id/cover', raw, async (req, res) => res.json(await tx((c) => saveImage(c, 'release', id(req.params.id), req.body))));
  r.delete('/releases/:id/cover', async (req, res) => { await tx((c) => removeImage(c, 'release', id(req.params.id))); res.json({ ok: true }); });

  return r;
}

/** Serves uploaded crew images and release covers. */
export async function serveImage(kind, slug, res, versioned) {
  const [table] = OWNERS[kind];
  const { rows } = await query(
    `SELECT i.mime, i.image FROM ${table} x JOIN images i ON i.owner = $1 || x.id WHERE x.slug = $2`, [`${kind}:`, slug]);
  if (!rows.length) return res.status(404).type('text').send('No image');
  res.set('Cache-Control', versioned ? 'public, max-age=31536000, immutable' : 'public, max-age=3600');
  return res.type(rows[0].mime).send(rows[0].image);
}
