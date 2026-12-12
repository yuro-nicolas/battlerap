// Checks every channel's public upload feed (youtube.com/feeds/videos.xml, its latest 15 videos).
// Feeds cost no API quota, so the site can check them often. This catches uploads that YouTube's
// live updates miss (often premieres from the big leagues) and covers hours GitHub skips its timer.
import { query } from './db.js';
import { collectVideos } from './collector.js';

const base = () => (process.env.YOUTUBE_FEED_BASE || 'https://www.youtube.com').replace(/\/$/, '');
const EVERY_MS = () => Math.max(60_000, Number(process.env.FEED_CHECK_MINUTES || 10) * 60_000);

export function parseFeed(xml) {
  return [...String(xml).matchAll(/<yt:videoId>([\w-]{11})<\/yt:videoId>/g)].map((m) => m[1]);
}

async function feedIds(channelId) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10_000);
  try {
    const res = await fetch(`${base()}/feeds/videos.xml?channel_id=${encodeURIComponent(channelId)}`, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`feed answered ${res.status}`);
    return parseFeed(await res.text());
  } finally {
    clearTimeout(timer);
  }
}

/** Checks all active channels' feeds and collects uploads the site doesn't have yet. */
export async function checkFeeds({ log = () => {} } = {}) {
  const { rows: sources } = await query('SELECT * FROM sources WHERE active ORDER BY id');
  const out = { channels: sources.length, newVideos: 0, approved: 0, failed: 0 };
  const one = async (source) => {
    try {
      const ids = await feedIds(source.channel_id);
      if (!ids.length) return;
      const { rows } = await query('SELECT youtube_video_id FROM videos WHERE youtube_video_id = ANY($1)', [ids]);
      const have = new Set(rows.map((r) => r.youtube_video_id));
      const unseen = ids.filter((id) => !have.has(id));
      if (!unseen.length) return;
      const r = await collectVideos(source, unseen);
      out.newVideos += r.newVideos;
      out.approved += r.approved;
      if (r.newVideos) log(`  ${source.channel_title || source.channel_id}: ${r.newVideos} new, ${r.approved} live`);
    } catch (err) {
      out.failed += 1;
      log(`  ${source.channel_title || source.channel_id}: ${err.message}`);
    }
  };
  // A few channels at a time, so a check takes seconds, not minutes.
  for (let i = 0; i < sources.length; i += 5) await Promise.all(sources.slice(i, i + 5).map(one));
  return out;
}

// Checks run in the background when someone uses the site, at most once every 10 minutes.
let lastStart = 0;
let running = null;
export function checkFeedsSoon() {
  const off = process.env.FEED_CHECKS === 'off' || (process.env.NODE_ENV === 'test' && process.env.FEED_CHECKS !== 'on');
  if (!process.env.YOUTUBE_API_KEY || off) return null;
  if (running || Date.now() - lastStart < EVERY_MS()) return running;
  lastStart = Date.now();
  running = checkFeeds()
    .then((r) => { if (r.newVideos) console.log(`Feed check: ${r.newVideos} new uploads, ${r.approved} live.`); return r; })
    .catch((err) => { console.error('Feed check failed:', err.message); return null; })
    .finally(() => { running = null; });
  return running;
}
export const resetFeedTimer = () => { lastStart = 0; };
