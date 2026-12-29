// Builds discographies and picks up new music. Usage: npm run music
import 'dotenv/config';
import { pool } from '../src/db.js';
import { findArtists, newReleases, screenReleases } from '../src/applemusic.js';
import { fromMusicBrainz, fromYouTube, newMusic } from '../src/discography.js';

process.env.MUSICBRAINZ_RETRIES ??= '8';
const log = (line) => console.log(line);
const until = Date.now() + Number(process.env.MUSIC_RUN_MINUTES ?? 60) * 60_000;
const step = async (name, fn) => {
  try { console.log(`${name}: ${JSON.stringify(await fn())}`); } catch (err) {
    // One source failing shouldn't stop the others.
    console.log(`::warning::${name} stopped: ${err.message}`);
    if (!err.quota) process.exitCode = 1;
  }
};
// New releases by artists already known, then more artists, then their catalogs.
await step('New releases', () => newReleases({ until, log }));
if (process.env.GEMINI_API_KEY) {
  await step('Checking releases', () => screenReleases({ log }));
  await step('Finding artists', () => findArtists({ until: Math.min(until, Date.now() + 12 * 60_000), log }));
  await step('Their releases', () => newReleases({ until, log }));
}
// MusicBrainz adds what's missing, and YouTube fills in the videos.
await step('MusicBrainz', () => fromMusicBrainz({ until, log }));
if (process.env.YOUTUBE_API_KEY) {
  await step('New music', () => newMusic({ log }));
  if (process.env.GEMINI_API_KEY) await step('YouTube discographies', () => fromYouTube({ until, log }));
}
if (process.env.GEMINI_API_KEY) await step('Checking releases', () => screenReleases({ log }));
await pool.end();
