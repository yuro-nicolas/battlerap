// Live updates: YouTube tells the site the moment a channel uploads, through Google's
// PubSubHubbub (WebSub) hub. Free, needs no account, and uses almost no YouTube quota.
// Docs: https://developers.google.com/youtube/v3/guides/push_notifications
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { query } from './db.js';
import { collectVideos } from './collector.js';

const LEASE_SECONDS = 828000; // about 9.5 days, the most the hub grants; renewed well before
const hubUrl = () => process.env.PUSH_HUB_URL || 'https://pubsubhubbub.appspot.com/subscribe';

/** The address YouTube's hub sends messages to, or null when the site's public address isn't known. */
export function callbackUrl() {
  const base = (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/$/, '');
  return /^https?:\/\//.test(base) ? `${base}/api/youtube/push` : null;
}
export const topicFor = (channelId) => `https://www.youtube.com/xml/feeds/videos.xml?channel_id=${channelId}`;
const channelOfTopic = (topic) => {
  try {
    return new URL(topic).searchParams.get('channel_id');
  } catch {
    return null;
  }
};

/** Asks the hub to start (or stop) sending a channel's uploads. The hub then confirms through verify(). */
export async function subscribe(source, mode = 'subscribe') {
  const callback = callbackUrl();
  if (!callback) throw new Error('Set PUBLIC_URL to the site’s address so YouTube knows where to send updates');
  let secret = source.push_secret;
  if (!secret) {
    secret = randomBytes(24).toString('hex');
    await query('UPDATE sources SET push_secret = $2 WHERE id = $1', [source.id, secret]);
  }
  const body = new URLSearchParams({
    'hub.callback': callback,
    'hub.topic': topicFor(source.channel_id),
    'hub.verify': 'async',
    'hub.mode': mode,
    'hub.secret': secret,
    'hub.lease_seconds': String(LEASE_SECONDS),
  });
  const res = await fetch(hubUrl(), { method: 'POST', body, headers: { 'content-type': 'application/x-www-form-urlencoded' } }).catch((err) => ({ ok: false, status: 0, text: async () => err.message }));
  const error = res.ok ? null : `The hub answered ${res.status || 'nothing'}: ${(await res.text()).slice(0, 200)}`;
  await query(
    `UPDATE sources SET push_requested_at = now(), push_error = $2 ${mode === 'unsubscribe' ? ', push_expires_at = NULL' : ''} WHERE id = $1`,
    [source.id, error],
  );
  if (error) throw new Error(error);
  return { requested: mode };
}

/**
 * Subscribes active channels whose subscription is missing or ends within 3 days, and unsubscribes
 * paused ones. Skips channels asked in the last hour, so a slow hub isn't asked twice.
 */
export async function renewDue() {
  if (!callbackUrl()) return { skipped: 'no public address', renewed: 0, stopped: 0 };
  const { rows: due } = await query(
    `SELECT * FROM sources
     WHERE active AND (push_expires_at IS NULL OR push_expires_at < now() + interval '3 days')
       AND (push_requested_at IS NULL OR push_requested_at < now() - interval '1 hour')`);
  const { rows: paused } = await query('SELECT * FROM sources WHERE NOT active AND push_expires_at > now()');
  const errors = [];
  for (const s of due) await subscribe(s).catch((err) => errors.push(`${s.channel_title || s.channel_id}: ${err.message}`));
  for (const s of paused) await subscribe(s, 'unsubscribe').catch((err) => errors.push(`${s.channel_title || s.channel_id}: ${err.message}`));
  return { renewed: due.length, stopped: paused.length, errors };
}

/** The hub checking a (un)subscription is really ours. Returns the challenge to echo, or null to refuse. */
export async function verify({ 'hub.mode': mode, 'hub.topic': topic, 'hub.challenge': challenge, 'hub.lease_seconds': lease, 'hub.reason': reason }) {
  const channelId = channelOfTopic(topic);
  if (!channelId) return null;
  const { rows: [source] } = await query('SELECT * FROM sources WHERE channel_id = $1', [channelId]);
  if (!source) return null;
  if (mode === 'denied') {
    await query('UPDATE sources SET push_error = $2, push_expires_at = NULL WHERE id = $1', [source.id, `YouTube’s hub refused: ${reason || 'no reason given'}`]);
    return null;
  }
  if (mode === 'subscribe') {
    if (!source.active || !challenge) return null; // a paused channel shouldn't be sending updates
    const seconds = Math.min(Number(lease) || LEASE_SECONDS, 30 * 86400);
    await query(`UPDATE sources SET push_expires_at = now() + ($2 || ' seconds')::interval, push_error = NULL WHERE id = $1`, [source.id, seconds]);
    return challenge;
  }
  if (mode === 'unsubscribe') {
    await query('UPDATE sources SET push_expires_at = NULL WHERE id = $1', [source.id]);
    return challenge ?? null;
  }
  return null;
}

/** Video and channel IDs in an Atom message from the hub. Deleted videos are ignored. */
export function parseNotification(xml) {
  const entries = [];
  for (const [, entry] of String(xml).matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const video = entry.match(/<yt:videoId>([\w-]{11})<\/yt:videoId>/)?.[1];
    const channel = entry.match(/<yt:channelId>([\w-]+)<\/yt:channelId>/)?.[1];
    if (video && channel) entries.push({ video, channel });
  }
  return entries;
}

/**
 * A message from the hub: checks its signature with the channel's secret, then collects the videos.
 * Returns what happened; anything unsigned or for an unknown channel is ignored.
 */
export async function handleNotification(rawBody, signatureHeader) {
  const entries = parseNotification(rawBody);
  if (!entries.length) return { ignored: 'no videos in the message' };
  const channelId = entries[0].channel;
  const { rows: [source] } = await query('SELECT * FROM sources WHERE channel_id = $1', [channelId]);
  if (!source?.push_secret) return { ignored: 'unknown channel' };
  const [algo, given] = String(signatureHeader ?? '').split('=');
  if (!['sha1', 'sha256'].includes(algo) || !given) return { ignored: 'unsigned' };
  const expected = createHmac(algo, source.push_secret).update(rawBody).digest('hex');
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(given, 'hex');
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ignored: 'bad signature' };

  await query('UPDATE sources SET push_last_ping_at = now() WHERE id = $1', [source.id]);
  if (!source.active) return { ignored: 'channel paused' };
  const ids = entries.filter((e) => e.channel === channelId).map((e) => e.video);
  return { source: source.channel_title || source.channel_id, ...(await collectVideos(source, ids)) };
}
