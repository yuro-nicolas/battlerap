// Feed checks: uploads the live updates missed are picked up from the channel's public feed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const DB = process.env.TEST_DATABASE_URL;
const skip = !DB && 'set TEST_DATABASE_URL to run';
let server, base, db, yt, feeds;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const videos = {
  OLDBATTLE01: { title: 'FlipTop - Apoc vs Shernan', live: 'none' },
  NEWBATTLE01: { title: 'FlipTop - Hazky vs EJ Power', live: 'none' },
  PREMIERE001: { title: 'FlipTop - Sinio vs Lhipkram', live: 'upcoming' },
};
const feedHits = [];
const feed = (ids) => `<?xml version="1.0"?><feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns="http://www.w3.org/2005/Atom">
${ids.map((id) => `<entry><id>yt:video:${id}</id><yt:videoId>${id}</yt:videoId><yt:channelId>UCflip</yt:channelId><title>${videos[id].title}</title></entry>`).join('\n')}</feed>`;

before(async () => {
  if (skip) return;
  process.env.DATABASE_URL = DB;
  delete process.env.ADMIN_PASSWORD_HASH;
  process.env.NODE_ENV = 'test';
  process.env.YOUTUBE_API_KEY = 'test';
  process.env.FEED_CHECKS = 'on';
  yt = createServer((rq, rs) => {
    const ids = (new URL(rq.url, 'http://x').searchParams.get('id') || '').split(',');
    rs.setHeader('content-type', 'application/json');
    rs.end(JSON.stringify({ items: ids.filter((id) => videos[id]).map((id) => ({
      id, snippet: { title: videos[id].title, channelId: 'UCflip', publishedAt: '2026-12-12T00:00:00Z', thumbnails: {}, liveBroadcastContent: videos[id].live },
      statistics: { viewCount: '10' }, contentDetails: { duration: 'PT25M' },
    })) }));
  }).listen(0);
  feeds = createServer((rq, rs) => {
    const ch = new URL(rq.url, 'http://x').searchParams.get('channel_id');
    feedHits.push(ch);
    if (ch === 'UCbroken') { rs.statusCode = 500; return rs.end('nope'); }
    rs.setHeader('content-type', 'application/atom+xml');
    rs.end(feed(ch === 'UCflip' ? ['PREMIERE001', 'NEWBATTLE01', 'OLDBATTLE01'] : []));
  }).listen(0);
  await Promise.all([yt, feeds].map((s) => new Promise((r) => s.once('listening', r))));
  process.env.YOUTUBE_API_BASE = `http://127.0.0.1:${yt.address().port}`;
  process.env.YOUTUBE_FEED_BASE = `http://127.0.0.1:${feeds.address().port}`;

  db = await import('../src/db.js');
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'));
  await db.query(`INSERT INTO leagues (name, slug) VALUES ('FlipTop', 'fliptop')`);
  await db.query(`INSERT INTO sources (league_id, channel_id, channel_title, uploads_playlist_id) VALUES (1, 'UCflip', 'FlipTop', 'UUflip'), (1, 'UCbroken', 'Broken', 'UUbroken')`);
  await db.query(`INSERT INTO sources (league_id, channel_id, channel_title, uploads_playlist_id, active) VALUES (1, 'UCpaused', 'Paused', 'UUpaused', false)`);
  await db.query(`INSERT INTO videos (youtube_video_id, source_id, title, published_at, parse_status) VALUES ('OLDBATTLE01', 1, 'FlipTop - Apoc vs Shernan', '2026-12-01', 'parsed')`);
  const { createApp } = await import('../server/app.js');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (skip) return;
  server.close(); yt.close(); feeds.close();
  await db.pool.end();
});

test('reading a feed', async () => {
  const { parseFeed } = await import('../src/feeds.js');
  assert.deepEqual(parseFeed(feed(['NEWBATTLE01', 'OLDBATTLE01'])), ['NEWBATTLE01', 'OLDBATTLE01']);
  assert.deepEqual(parseFeed('<html>nope</html>'), []);
});

test('a visit checks the feeds in the background and adds the missed upload', { skip }, async () => {
  const before = (await fetch(`${base}/api/public/battles`).then((r) => r.json())).total;
  assert.equal(before, 0);
  // That visit started a check; give it a moment.
  for (let i = 0; i < 40 && (await db.query(`SELECT 1 FROM videos WHERE youtube_video_id = 'NEWBATTLE01'`)).rowCount === 0; i++) await wait(50);
  const { rows } = await db.query('SELECT youtube_video_id, parse_status FROM videos ORDER BY youtube_video_id');
  assert.deepEqual(rows.map((r) => r.youtube_video_id), ['NEWBATTLE01', 'OLDBATTLE01'], 'the premiere waits until it has aired');
  const battles = await fetch(`${base}/api/public/battles`).then((r) => r.json());
  assert.equal(battles.items[0].title, 'FlipTop - Hazky vs EJ Power');
  assert.ok(!feedHits.includes('UCpaused'), 'paused channels are skipped');

  // More visits within 10 minutes don't check again.
  const hits = feedHits.length;
  await fetch(`${base}/api/public/battles`);
  await wait(100);
  assert.equal(feedHits.length, hits);
});

test('the premiere goes on once it has aired; a broken feed does not stop the rest', { skip }, async () => {
  videos.PREMIERE001.live = 'none';
  const { checkFeeds } = await import('../src/feeds.js');
  const r = await checkFeeds();
  assert.equal(r.newVideos, 1);
  assert.equal(r.failed, 1, 'the broken channel is reported');
  assert.equal((await db.query(`SELECT 1 FROM videos WHERE youtube_video_id = 'PREMIERE001'`)).rowCount, 1);
  assert.equal((await checkFeeds()).newVideos, 0, 'nothing new the second time');
});
