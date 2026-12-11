// Live updates: subscribing through the hub, confirming, and handling upload messages.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const DB = process.env.TEST_DATABASE_URL;
const skip = !DB && 'set TEST_DATABASE_URL to run';
let server, base, db, hub, yt;
const hubLog = [];
const titles = { NEWBATTLE01: 'FlipTop - Apoc vs Shernan', RETITLED001: 'FlipTop Ahon highlights' };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const atom = (videoId, channelId = 'UCflip') => `<?xml version='1.0' encoding='UTF-8'?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns="http://www.w3.org/2005/Atom">
  <link rel="hub" href="https://pubsubhubbub.appspot.com"/>
  <title>YouTube video feed</title>
  <entry>
    <id>yt:video:${videoId}</id>
    <yt:videoId>${videoId}</yt:videoId>
    <yt:channelId>${channelId}</yt:channelId>
    <title>${titles[videoId] ?? 'x'}</title>
  </entry>
</feed>`;
const notify = async (body, secret) => fetch(`${base}/api/youtube/push`, {
  method: 'POST',
  headers: { 'content-type': 'application/atom+xml', ...(secret ? { 'x-hub-signature': `sha1=${createHmac('sha1', secret).update(body).digest('hex')}` } : {}) },
  body,
});
const secretOf = async () => (await db.query(`SELECT push_secret FROM sources WHERE channel_id = 'UCflip'`)).rows[0].push_secret;

before(async () => {
  if (skip) return;
  process.env.DATABASE_URL = DB;
  delete process.env.ADMIN_PASSWORD_HASH;
  process.env.NODE_ENV = 'test';
  process.env.YOUTUBE_API_KEY = 'test';
  // Stand-in for YouTube's videos endpoint.
  yt = createServer((rq, rs) => {
    const ids = (new URL(rq.url, 'http://x').searchParams.get('id') || '').split(',');
    const items = ids.filter((id) => titles[id]).map((id) => ({
      id, snippet: { title: titles[id], channelId: 'UCflip', publishedAt: '2026-12-11T00:00:00Z', thumbnails: {} },
      statistics: { viewCount: '10' }, contentDetails: { duration: 'PT25M' },
    }));
    rs.setHeader('content-type', 'application/json');
    rs.end(JSON.stringify({ items }));
  }).listen(0);
  // Stand-in for Google's hub: answers 202, then confirms by calling the site back, like the real one.
  hub = createServer((rq, rs) => {
    let body = '';
    rq.on('data', (c) => { body += c; });
    rq.on('end', async () => {
      const form = new URLSearchParams(body);
      rs.statusCode = 202;
      rs.end();
      const q = new URLSearchParams({ 'hub.mode': form.get('hub.mode'), 'hub.topic': form.get('hub.topic'), 'hub.challenge': `c-${hubLog.length}`, 'hub.lease_seconds': '828000' });
      const answer = await fetch(`${form.get('hub.callback')}?${q}`);
      hubLog.push({ mode: form.get('hub.mode'), topic: form.get('hub.topic'), secret: form.get('hub.secret'), status: answer.status, echoed: await answer.text(), challenge: q.get('hub.challenge') });
    });
  }).listen(0);
  await Promise.all([yt, hub].map((s) => new Promise((r) => s.once('listening', r))));
  process.env.YOUTUBE_API_BASE = `http://127.0.0.1:${yt.address().port}`;
  process.env.PUSH_HUB_URL = `http://127.0.0.1:${hub.address().port}/subscribe`;

  db = await import('../src/db.js');
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'));
  await db.query(`INSERT INTO leagues (name, slug) VALUES ('FlipTop', 'fliptop')`);
  await db.query(`INSERT INTO sources (league_id, channel_id, channel_title, uploads_playlist_id) VALUES (1, 'UCflip', 'FlipTop', 'UUflip')`);
  // An earlier upload whose title couldn't be read yet.
  await db.query(`INSERT INTO videos (youtube_video_id, source_id, title, published_at, parse_status) VALUES ('RETITLED001', 1, 'FlipTop Ahon highlights', '2026-12-01', 'not_battle')`);

  const { createApp } = await import('../server/app.js');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  process.env.PUBLIC_URL = base;
});

after(async () => {
  if (skip) return;
  server.close();
  hub.close();
  yt.close();
  await db.pool.end();
});

test('without a public address, nothing is subscribed', { skip }, async () => {
  const { renewDue } = await import('../src/push.js');
  const saved = process.env.PUBLIC_URL;
  delete process.env.PUBLIC_URL;
  delete process.env.RENDER_EXTERNAL_URL;
  assert.equal((await renewDue()).skipped, 'no public address');
  process.env.PUBLIC_URL = saved;
});

test('subscribing: the hub is asked, then confirms with the site', { skip }, async () => {
  const { renewDue } = await import('../src/push.js');
  const r = await renewDue();
  assert.equal(r.renewed, 1);
  await wait(300);
  const [first] = hubLog;
  assert.equal(first.mode, 'subscribe');
  assert.equal(first.topic, 'https://www.youtube.com/xml/feeds/videos.xml?channel_id=UCflip');
  assert.equal(first.status, 200);
  assert.equal(first.echoed, first.challenge, 'the site echoes the challenge');
  assert.equal(first.secret, await secretOf(), 'a per-channel secret is stored and shared with the hub');
  const { rows: [s] } = await db.query(`SELECT push_expires_at > now() + interval '9 days' AS long FROM sources`);
  assert.equal(s.long, true);
  // Asked recently: not asked again.
  assert.equal((await renewDue()).renewed, 0);
});

test('confirmations for unknown channels are refused', { skip }, async () => {
  const q = new URLSearchParams({ 'hub.mode': 'subscribe', 'hub.topic': 'https://www.youtube.com/xml/feeds/videos.xml?channel_id=UCnope', 'hub.challenge': 'x' });
  assert.equal((await fetch(`${base}/api/youtube/push?${q}`)).status, 404);
});

test('an upload message puts the battle live within moments', { skip }, async () => {
  const body = atom('NEWBATTLE01');
  assert.equal((await notify(body, 'wrong-secret')).status, 204);
  await wait(200);
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM videos WHERE youtube_video_id = 'NEWBATTLE01'`)).rows[0].n, 0, 'a bad signature is ignored');
  assert.equal((await notify(body)).status, 204);
  await wait(200);
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM videos WHERE youtube_video_id = 'NEWBATTLE01'`)).rows[0].n, 0, 'an unsigned message is ignored');

  assert.equal((await notify(body, await secretOf())).status, 204);
  await wait(500);
  const { rows: [v] } = await db.query(`SELECT parse_status FROM videos WHERE youtube_video_id = 'NEWBATTLE01'`);
  assert.equal(v.parse_status, 'approved');
  const home = await (await fetch(`${base}/api/public/battles`)).json();
  assert.ok(home.items.some((b) => b.title === 'FlipTop - Apoc vs Shernan'));
  const { rows: [s] } = await db.query('SELECT push_last_ping_at IS NOT NULL AS pinged FROM sources');
  assert.equal(s.pinged, true);

  // The same message again changes nothing.
  await notify(body, await secretOf());
  await wait(300);
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM battles`)).rows[0].n, 1);
});

test('a corrected title on a video that isn’t live yet is read again', { skip }, async () => {
  titles.RETITLED001 = 'FlipTop - Lhipkram vs Sur Henyo';
  await notify(atom('RETITLED001'), await secretOf());
  await wait(500);
  const { rows: [v] } = await db.query(`SELECT title, parse_status FROM videos WHERE youtube_video_id = 'RETITLED001'`);
  assert.equal(v.title, 'FlipTop - Lhipkram vs Sur Henyo');
  assert.equal(v.parse_status, 'approved');
});

test('pausing a channel unsubscribes it', { skip }, async () => {
  const before = hubLog.length;
  assert.equal((await fetch(`${base}/api/admin/sources/1`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ active: false }) })).status, 200);
  await wait(400);
  const last = hubLog.at(-1);
  assert.equal(hubLog.length, before + 1);
  assert.equal(last.mode, 'unsubscribe');
  assert.equal(last.status, 200);
  const { rows: [s] } = await db.query('SELECT push_expires_at FROM sources');
  assert.equal(s.push_expires_at, null);
  // Messages for a paused channel are ignored.
  titles.PAUSED00001 = 'FlipTop - A vs B';
  await notify(atom('PAUSED00001'), await secretOf());
  await wait(300);
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM videos WHERE youtube_video_id = 'PAUSED00001'`)).rows[0].n, 0);
});

test('the admin shows live-update status and can turn it on', { skip }, async () => {
  await fetch(`${base}/api/admin/sources/1`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ active: true }) });
  await wait(400);
  const [s] = await (await fetch(`${base}/api/admin/leagues/1/sources`)).json();
  assert.ok(new Date(s.push_expires_at) > new Date(), 'resuming subscribes again');
  assert.equal((await (await fetch(`${base}/api/admin/push/status`)).json()).callback, `${base}/api/youtube/push`);
  assert.equal((await fetch(`${base}/api/admin/sources/1/push`, { method: 'POST' })).status, 200);
});
