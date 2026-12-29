// Minimal YouTube Data API v3 client. Uses an API key only (no OAuth).
// Quota: every call here costs 1 unit. search.list is deliberately not used.
import 'dotenv/config';

const base = () => process.env.YOUTUBE_API_BASE || 'https://www.googleapis.com/youtube/v3';

async function call(endpoint, params) {
  const key = process.env.YOUTUBE_API_KEY;
  if (!key) throw new Error('YOUTUBE_API_KEY is not set.');
  const url = new URL(`${base()}/${endpoint}`);
  for (const [k, v] of Object.entries({ ...params, key })) url.searchParams.set(k, v);
  const res = await fetch(url);
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`YouTube ${endpoint} failed (${res.status}): ${body.slice(0, 300)}`);
  }
  return res.json();
}

/** Accepts a channel URL, @handle or UC… id and returns how to look it up. */
export function parseChannelInput(input) {
  const s = input.trim();
  const idMatch = s.match(/(?:^|\/channel\/)(UC[\w-]{22})(?:[/?]|$)/);
  if (idMatch) return { id: idMatch[1] };
  const handleMatch = s.match(/(?:^|youtube\.com\/)(@[\w.-]+)/);
  if (handleMatch) return { forHandle: handleMatch[1] };
  throw new Error(`Can't read a channel from "${input}". Use a youtube.com/@handle or /channel/UC… URL.`);
}

/** Returns { channelId, title, uploadsPlaylistId } or null if not found. */
export async function getChannel(input) {
  const lookup = parseChannelInput(input);
  const data = await call('channels', { part: 'snippet,contentDetails', ...lookup });
  const ch = data.items?.[0];
  if (!ch) return null;
  return {
    channelId: ch.id,
    title: ch.snippet.title,
    uploadsPlaylistId: ch.contentDetails.relatedPlaylists.uploads,
  };
}

/**
 * Yields video IDs from an uploads playlist, newest first, one page (50) at a time.
 * The caller stops iterating once it reaches a video it already has.
 */
export async function* listUploads(playlistId, { maxPages = 20 } = {}) {
  let pageToken;
  for (let page = 0; page < maxPages; page++) {
    const data = await call('playlistItems', {
      part: 'contentDetails',
      playlistId,
      maxResults: 50,
      ...(pageToken ? { pageToken } : {}),
    });
    yield (data.items || []).map((i) => i.contentDetails.videoId);
    pageToken = data.nextPageToken;
    if (!pageToken) return;
  }
}

/** "PT1H2M3S" → 3723 seconds. */
export function parseDuration(iso) {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso ?? '');
  if (!m) return null;
  const [, d = 0, h = 0, min = 0, sec = 0] = m.map((x) => Number(x ?? 0));
  return d * 86400 + h * 3600 + min * 60 + sec;
}

/** Fetches details for up to any number of IDs, 50 per call. */
export async function getVideos(ids) {
  const out = [];
  for (let i = 0; i < ids.length; i += 50) {
    const data = await call('videos', { part: 'snippet,statistics,contentDetails', id: ids.slice(i, i + 50).join(','), maxResults: 50 });
    for (const v of data.items || []) {
      const thumbs = v.snippet.thumbnails || {};
      out.push({
        youtubeVideoId: v.id,
        title: v.snippet.title,
        description: v.snippet.description,
        publishedAt: v.snippet.publishedAt,
        thumbnailUrl: (thumbs.high || thumbs.medium || thumbs.default || {}).url || null,
        viewCount: v.statistics?.viewCount != null ? Number(v.statistics.viewCount) : null,
        durationSeconds: parseDuration(v.contentDetails?.duration),
        channelId: v.snippet.channelId,
        channelTitle: v.snippet.channelTitle,
        // 'upcoming' = a premiere or stream that hasn't aired yet; 'live' = airing now; 'none' = a normal video.
        live: v.snippet.liveBroadcastContent || 'none',
      });
    }
  }
  return out;
}

/** Video ID from a YouTube link (watch, youtu.be, shorts, live, embed) or a bare 11-character ID; null if none. */
export function parseVideoId(input) {
  const text = String(input ?? '').trim();
  if (/^[\w-]{11}$/.test(text)) return text;
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^(www|m|music)\./, '');
  let id = null;
  if (host === 'youtu.be') id = url.pathname.slice(1).split('/')[0];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    id = url.searchParams.get('v') || url.pathname.match(/^\/(?:shorts|live|embed|v)\/([\w-]{11})/)?.[1] || null;
  }
  return id && /^[\w-]{11}$/.test(id) ? id : null;
}

/** Ids of the 50 best matches for a search (100 units). */
export async function searchVideoIds(q) {
  const data = await call('search', { part: 'id', type: 'video', q, maxResults: 50 });
  return (data.items || []).map((it) => it.id?.videoId).filter(Boolean);
}

// Search for videos (search.list costs 100 quota units), then fetch the details the
// matcher needs in one videos.list call (1 unit): length, channel name, embeddable.
export async function searchVideos(q, { max = 10 } = {}) {
  const data = await call('search', { part: 'snippet', type: 'video', q, maxResults: max, videoEmbeddable: 'true' });
  const ids = (data.items || []).map((it) => it.id?.videoId).filter(Boolean);
  if (!ids.length) return [];
  const details = await call('videos', { part: 'snippet,contentDetails,status', id: ids.join(','), maxResults: 50 });
  const byId = new Map((details.items || []).map((v) => [v.id, v]));
  return ids.map((id, rank) => {
    const v = byId.get(id);
    if (!v) return null;
    return {
      id,
      rank,
      title: v.snippet?.title || '',
      channelTitle: v.snippet?.channelTitle || '',
      description: v.snippet?.description || '',
      durationSeconds: parseDuration(v.contentDetails?.duration),
      embeddable: v.status?.embeddable !== false,
      public: (v.status?.privacyStatus || 'public') === 'public',
    };
  }).filter(Boolean);
}
