// MusicBrainz import: open music data (core data is CC0), so albums, EPs and singles with their
// tracklists and featured artists don't have to be typed by hand. Covers come from the Cover Art Archive.
// API: https://musicbrainz.org/doc/MusicBrainz_API — 1 request a second, with a User-Agent that says who we are.
import { Router } from 'express';
import { query } from '../src/db.js';
import { HttpError, tx } from './services.js';
import { saveRelease } from './music.js';

const mbBase = () => (process.env.MUSICBRAINZ_BASE || 'https://musicbrainz.org/ws/2').replace(/\/$/, '');
const caaBase = () => (process.env.COVERART_BASE || 'https://coverartarchive.org').replace(/\/$/, '');
const agent = () => `Battlerap/1.0 ( ${process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || 'https://battlerap.onrender.com'} )`;

let last = 0;
async function mb(path, attempt = 0) {
  // Keep to MusicBrainz's limit of one request a second.
  const waitMs = last + 1100 - Date.now();
  if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs));
  last = Date.now();
  const res = await fetch(`${mbBase()}${path}${path.includes('?') ? '&' : '?'}fmt=json`, { headers: { 'user-agent': agent(), accept: 'application/json' } })
    .catch(() => null);
  if (!res) throw new HttpError(502, 'Couldn’t reach MusicBrainz. Try again in a minute');
  // Shared addresses (GitHub's) are often told to wait; background jobs do, the admin page doesn't.
  if (res.status === 503 && attempt < Number(process.env.MUSICBRAINZ_RETRIES ?? 0)) {
    await new Promise((r) => setTimeout(r, 3000 * (attempt + 1)));
    return mb(path, attempt + 1);
  }
  if (res.status === 503) throw new HttpError(503, 'MusicBrainz is busy. Wait a few seconds and try again');
  if (res.status === 404) throw new HttpError(404, 'Not found on MusicBrainz');
  if (!res.ok) throw new HttpError(502, `MusicBrainz answered ${res.status}`);
  return res.json();
}

/** "Loonie feat. Abra" from a MusicBrainz artist credit. */
export const creditText = (credit = []) => credit.map((c) => `${c.name}${c.joinphrase ?? ''}`).join('').trim();

const kindOf = (group) => {
  const secondary = (group['secondary-types'] || []).map((t) => t.toLowerCase());
  if (secondary.includes('mixtape/street')) return 'mixtape';
  return { album: 'album', ep: 'ep', single: 'single' }[String(group['primary-type'] || '').toLowerCase()] || 'album';
};
const yearOf = (date) => (/^\d{4}/.test(date || '') ? Number(date.slice(0, 4)) : null);

export async function searchArtists(q) {
  const term = String(q ?? '').trim();
  if (term.length < 2) throw new HttpError(400, 'Type at least two letters');
  const data = await mb(`/artist?query=${encodeURIComponent(term)}&limit=12`);
  return (data.artists || []).map((a) => ({
    id: a.id, name: a.name, disambiguation: a.disambiguation || null, type: a.type || null,
    country: a.country || null, area: a.area?.name || null, since: yearOf(a['life-span']?.begin),
    tags: (a.tags || []).map((t) => t.name),
  }));
}

export async function artistGroups(artistId) {
  if (!/^[0-9a-f-]{36}$/.test(artistId)) throw new HttpError(400, 'Bad MusicBrainz artist id');
  const data = await mb(`/release-group?artist=${artistId}&type=album|ep|single&limit=100`);
  const groups = data['release-groups'] || [];
  const { rows } = await query('SELECT musicbrainz_id, slug FROM releases WHERE musicbrainz_id = ANY($1)', [groups.map((g) => g.id)]);
  const imported = new Map(rows.map((r) => [r.musicbrainz_id, r.slug]));
  return groups
    .filter((g) => !(g['secondary-types'] || []).some((t) => ['Compilation', 'Live', 'Remix', 'DJ-mix', 'Interview'].includes(t)))
    .map((g) => ({
      id: g.id, title: g.title, kind: kindOf(g), year: yearOf(g['first-release-date']),
      secondary: g['secondary-types'] || [], imported: imported.get(g.id) ?? null,
    }))
    .sort((a, b) => (b.year ?? 0) - (a.year ?? 0) || a.title.localeCompare(b.title));
}

/** Imports one release group: its first official release's tracklist, featured artists and cover. */
export async function importGroup(groupId, { artist: byOverride } = {}) {
  if (!/^[0-9a-f-]{36}$/.test(groupId)) throw new HttpError(400, 'Bad MusicBrainz release id');
  const already = (await query('SELECT slug FROM releases WHERE musicbrainz_id = $1', [groupId])).rows[0];
  if (already) throw new HttpError(409, 'Already imported', { slug: already.slug });

  const data = await mb(`/release?release-group=${groupId}&inc=recordings+artist-credits+release-groups+url-rels&limit=100`);
  const releases = data.releases || [];
  if (!releases.length) throw new HttpError(404, 'MusicBrainz has no releases for that');
  // The first official release, else the first one listed.
  const pick = [...releases].sort((a, b) => (a.status === 'Official' ? 0 : 1) - (b.status === 'Official' ? 0 : 1) || String(a.date || '9999').localeCompare(String(b.date || '9999')))[0];
  const group = pick['release-group'] || {};
  const releaseCredit = creditText(pick['artist-credit']);
  const tracks = (pick.media || []).flatMap((m) => m.tracks || []).slice(0, 60).map((t) => {
    const credit = creditText(t['artist-credit'] || t.recording?.['artist-credit']);
    return {
      title: t.title || t.recording?.title,
      artist: credit && credit !== releaseCredit ? credit : '',
      length_ms: t.length ?? t.recording?.length ?? null, // helps match the right YouTube video later
    };
  }).filter((t) => t.title);

  // A Spotify album link, when any release of this album lists one (free, no Spotify account needed).
  const spotify = releases.flatMap((r) => r.relations || [])
    .map((rel) => rel.url?.resource || '')
    .find((u) => /^https:\/\/open\.spotify\.com\/album\/[A-Za-z0-9]+/.test(u)) || null;

  // Use the cover only if the Cover Art Archive has one.
  let cover = null;
  const coverUrl = `${caaBase()}/release-group/${groupId}/front-500`;
  const head = await fetch(coverUrl, { method: 'HEAD', redirect: 'follow', headers: { 'user-agent': agent() } }).catch(() => null);
  if (head?.ok) cover = coverUrl;

  return tx(async (client) => {
    const saved = await saveRelease(client, null, {
      title: group.title || pick.title,
      kind: kindOf(group),
      year: yearOf(group['first-release-date'] || pick.date),
      artist: String(byOverride ?? '').trim() || releaseCredit,
      spotify_url: spotify,
      notes: null,
      tracks,
    });
    // The archive's own address, checked above (always https outside tests).
    await client.query('UPDATE releases SET musicbrainz_id = $2, cover_url = $3 WHERE id = $1', [saved.id, groupId, cover]);
    return { ...saved, title: group.title || pick.title, tracks: tracks.length, cover: Boolean(cover), spotify: Boolean(spotify) };
  });
}

export function musicbrainzRouter() {
  const r = Router();
  r.get('/artists', async (req, res) => res.json(await searchArtists(req.query.q)));
  r.get('/artists/:id/groups', async (req, res) => res.json(await artistGroups(req.params.id)));
  r.post('/import', async (req, res) => res.status(201).json(await importGroup(String(req.body?.group_id ?? ''), { artist: req.body?.artist })));
  return r;
}
