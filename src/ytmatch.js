// Finds each track's YouTube video automatically, so the player can play full songs for
// everyone (Spotify only plays full songs for Premium listeners). Uses YouTube search, which
// costs 100 quota units a time, so it keeps to a daily budget and leaves the rest of the
// 10,000 daily units for battle collection.
import { query } from './db.js';
import { searchVideos } from './youtube.js';
import { splitCredits } from '../server/music.js';

const KIND = 'ytmatch';
const SEARCH_COST = 101; // search.list (100) + videos.list (1)
export const dailyBudget = () => {
  const n = Number(process.env.YT_MATCH_DAILY_UNITS ?? 3000);
  return Number.isFinite(n) && n >= 0 ? n : 3000;
};
// YouTube's quota day starts at midnight Pacific time.
const quotaDay = "(now() AT TIME ZONE 'America/Los_Angeles')::date";

export async function unitsUsedToday() {
  const { rows } = await query(`SELECT units FROM api_usage WHERE day = ${quotaDay} AND kind = $1`, [KIND]);
  return rows[0]?.units ?? 0;
}
async function spend(units) {
  await query(
    `INSERT INTO api_usage (day, kind, units) VALUES (${quotaDay}, $1, $2)
     ON CONFLICT (day, kind) DO UPDATE SET units = api_usage.units + EXCLUDED.units`, [KIND, units]);
}

const plain = (s) => String(s ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/&/g, ' and ').replace(/[^a-z0-9ñ]+/g, ' ').trim();
const words = (s) => plain(s).split(' ').filter(Boolean);
// "Song (feat. X)" → "Song": featured artists often aren't in the YouTube title.
const baseTitle = (t) => String(t).replace(/[([]\s*(feat|ft|featuring|with|prod)\b[^)\]]*[)\]]/gi, '').replace(/\s+(feat|ft)\.?\s.*$/i, '').trim();

// Words that mean "not the original recording", unless the track title itself has them.
const NOT_ORIGINAL = ['live', 'cover', 'karaoke', 'instrumental', 'reaction', 'react', 'remix', 'sped up', 'speed up',
  'slowed', 'nightcore', '8d', 'reverb', 'tutorial', 'type beat', 'acapella', 'a cappella', 'teaser', 'snippet',
  'trailer', 'minus one', 'lesson', 'chords', 'review', 'mashup', 'bass boosted'];

/** Scores one search result for a track. Returns null when it's clearly the wrong video. */
export function scoreCandidate(track, c) {
  if (!c.embeddable || !c.public) return null;
  const vTitle = ` ${plain(c.title)} `;
  const channel = plain(c.channelTitle);
  const songWords = words(baseTitle(track.title));
  if (!songWords.length) return null;

  const tTitle = ` ${plain(track.title)} `;
  for (const w of NOT_ORIGINAL) if (vTitle.includes(` ${w} `) && !tTitle.includes(` ${w} `)) return null;

  // Most of the song title's words must appear in the video title.
  const have = songWords.filter((w) => vTitle.includes(` ${w} `)).length;
  const coverage = have / songWords.length;
  if (coverage < (songWords.length <= 2 ? 1 : 0.75)) return null;

  // The artist must show up in the channel name or the video title.
  // The release's artist(s) plus anyone featured on the track.
  const artists = [...splitCredits(track.release_artist), ...splitCredits(track.artist)].map(plain).filter(Boolean);
  let artistScore = 0;
  for (const a of artists) {
    if (channel === `${a} topic`) artistScore = Math.max(artistScore, 4); // YouTube's official "Artist - Topic" upload
    else if (channel === a || channel === `${a} official` || channel === `${a} vevo` || channel.replace(/ /g, '') === a.replace(/ /g, '')) artistScore = Math.max(artistScore, 3);
    else if (` ${channel} `.includes(` ${a} `)) artistScore = Math.max(artistScore, 2);
    else if (vTitle.includes(` ${a} `)) artistScore = Math.max(artistScore, 1.5);
  }
  if (!artistScore) return null;

  // Length check: within a few seconds of the known length; otherwise a song-like length.
  let lengthScore = 0;
  const secs = c.durationSeconds;
  if (track.length_ms && secs) {
    const diff = Math.abs(secs - track.length_ms / 1000);
    if (diff <= 7) lengthScore = 2;
    else if (diff <= 20) lengthScore = 0.5;
    else return null;
  } else if (secs != null && (secs < 60 || secs > 900)) return null;

  return artistScore + lengthScore + coverage - c.rank * 0.05;
}

export const MIN_SCORE = 3;

/** The best acceptable video for a track from search results, or null. */
export function pickVideo(track, candidates) {
  let best = null;
  for (const c of candidates) {
    const score = scoreCandidate(track, c);
    if (score != null && score >= MIN_SCORE && (!best || score > best.score)) best = { ...c, score };
  }
  return best;
}

const TRACK_SQL = `
  SELECT t.id, t.title, t.artist, t.length_ms, r.artist AS release_artist
  FROM tracks t JOIN releases r ON r.id = t.release_id`;

async function matchOne(track) {
  const artist = splitCredits(track.release_artist)[0] || track.release_artist;
  const results = await searchVideos(`${artist} ${baseTitle(track.title)}`);
  await spend(SEARCH_COST);
  const best = pickVideo(track, results);
  // Only fill tracks that are still empty (someone may have added a link meanwhile).
  await query(
    `UPDATE tracks SET youtube_checked_at = now(),
       youtube_id = CASE WHEN youtube_id IS NULL THEN $2 ELSE youtube_id END,
       youtube_auto = CASE WHEN youtube_id IS NULL AND $2::text IS NOT NULL THEN true ELSE youtube_auto END
     WHERE id = $1`, [track.id, best?.id ?? null]);
  return best;
}

/**
 * Matches tracks that have no YouTube video yet. Tracks with no match are tried again
 * after 30 days (new uploads appear). Stops at the daily budget.
 */
export async function matchTracks({ limit = 10, releaseId = null, force = false, log = () => {} } = {}) {
  const out = { checked: 0, found: 0, budgetLeft: 0, stopped: null };
  const where = releaseId
    ? `WHERE t.youtube_id IS NULL AND t.release_id = $1 ${force ? '' : "AND (t.youtube_checked_at IS NULL OR t.youtube_checked_at < now() - interval '1 day')"}`
    : `WHERE t.youtube_id IS NULL AND (t.youtube_checked_at IS NULL OR t.youtube_checked_at < now() - interval '30 days')`;
  const { rows: tracks } = await query(
    `${TRACK_SQL} ${where} ORDER BY t.youtube_checked_at NULLS FIRST, r.release_date DESC NULLS LAST, t.release_id, t.position LIMIT ${Number(limit) | 0}`,
    releaseId ? [releaseId] : []);
  for (const t of tracks) {
    const left = dailyBudget() - await unitsUsedToday();
    if (left < SEARCH_COST) { out.stopped = 'daily budget used'; break; }
    const best = await matchOne(t);
    out.checked += 1;
    if (best) out.found += 1;
    log(best ? `  found: ${t.title} → ${best.title} (${best.channelTitle})` : `  not found: ${t.title}`);
  }
  out.budgetLeft = Math.max(0, dailyBudget() - await unitsUsedToday());
  return out;
}
