// End-to-end collector test against a real Postgres and a fake YouTube API.
// Runs only when TEST_DATABASE_URL is set; it drops and recreates every table in that database.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';

const DB = process.env.TEST_DATABASE_URL;
const skip = !DB && 'set TEST_DATABASE_URL to run';

// 120 fake uploads, newest first, spread over 3 pages.
let uploads = Array.from({ length: 120 }, (_, i) => `vid${String(120 - i).padStart(3, '0')}`);
const titleFor = (id) => {
  const n = Number(id.slice(3));
  if (n % 10 === 0) return `FlipTop Event ${n} Trailer`;
  if (n % 7 === 0) return `Random upload ${n}`;
  return `FlipTop - Emcee ${n} vs Rival ${n}`;
};
const calls = [];

let server, db, collector;

before(async () => {
  if (skip) return;
  server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const endpoint = url.pathname.split('/').pop();
    calls.push(endpoint);
    let body;
    if (endpoint === 'playlistItems') {
      const start = Number(url.searchParams.get('pageToken') || 0);
      const page = uploads.slice(start, start + 50);
      body = {
        items: page.map((videoId) => ({ contentDetails: { videoId } })),
        ...(start + 50 < uploads.length ? { nextPageToken: String(start + 50) } : {}),
      };
    } else if (endpoint === 'videos') {
      const ids = url.searchParams.get('id').split(',');
      body = {
        items: ids.map((id) => ({
          id,
          snippet: { title: titleFor(id), description: '', publishedAt: '2026-01-01T00:00:00Z', thumbnails: { high: { url: `https://i.ytimg.com/${id}.jpg` } } },
          statistics: { viewCount: '1000' },
          contentDetails: { duration: id === 'vid133' ? 'PT45S' : 'PT22M10S' },
        })),
      };
    } else {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
  await new Promise((r) => server.listen(0, r));
  process.env.YOUTUBE_API_BASE = `http://127.0.0.1:${server.address().port}`;
  process.env.YOUTUBE_API_KEY = 'test';
  process.env.DATABASE_URL = DB;
  process.env.AUTO_APPROVE = 'false'; // these tests check what the parser read

  db = await import('../src/db.js');
  collector = await import('../src/collector.js');
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'));
  await db.query(`INSERT INTO leagues (name, slug) VALUES ('FlipTop', 'fliptop')`);
  await db.query(`INSERT INTO sources (league_id, channel_id, channel_title, uploads_playlist_id)
                  VALUES (1, 'UCtest', 'Test channel', 'UUtest')`);
  await db.query(`INSERT INTO emcees (display_name, slug) VALUES ('Emcee 1', 'emcee-1')`);
  await db.query(`INSERT INTO emcee_aliases (emcee_id, alias, normalized_alias) VALUES (1, 'Emcee 1', 'emcee1')`);
});

after(async () => {
  if (skip) return;
  server.close();
  await db.pool.end();
});

test('first run backfills the whole channel', { skip }, async () => {
  const { results } = await collector.runCollector();
  assert.equal(results[0].newVideos, 120);
  const { rows } = await db.query('SELECT parse_status, count(*)::int AS n FROM videos GROUP BY 1 ORDER BY 1');
  const counts = Object.fromEntries(rows.map((r) => [r.parse_status, r.n]));
  assert.equal(counts.not_battle, 12); // every 10th is a trailer
  assert.equal(counts.needs_review, 16); // 17 multiples of 7, minus 70 (already a trailer)
  assert.equal(counts.parsed, 92);
});

test('known emcees are matched and unknown ones flagged', { skip }, async () => {
  const { rows } = await db.query(`SELECT parsed_json FROM videos WHERE youtube_video_id = 'vid001'`);
  const p = rows[0].parsed_json;
  assert.equal(p.sides[0][0].emceeId, 1);
  assert.deepEqual(p.unknown, ['Rival 1']);
});

test('an interrupted first run picks up the older videos it missed', { skip }, async () => {
  // Simulate a first run stopped halfway: newest 70 saved, oldest 50 missing, channel never finished.
  await db.query(`DELETE FROM videos WHERE youtube_video_id <= 'vid050'`);
  await db.query('UPDATE sources SET last_checked_at = NULL');
  const { results } = await collector.runCollector();
  assert.equal(results[0].newVideos, 50);
  const { rows } = await db.query('SELECT count(*)::int AS n FROM videos');
  assert.equal(rows[0].n, 120);
});

test('later runs stop at the first known video', { skip }, async () => {
  uploads = ['vid122', 'vid121', ...uploads];
  calls.length = 0;
  const { results } = await collector.runCollector();
  assert.equal(results[0].newVideos, 2);
  assert.equal(calls.filter((c) => c === 'playlistItems').length, 1);
});

test('a result cannot be saved without a source link', { skip }, async () => {
  await assert.rejects(
    db.query(`INSERT INTO battles (title, winner_side) VALUES ('x', 1)`),
    /result_needs_source/,
  );
});

test('with auto-approve on, readable new videos go live and the rest stay hidden', { skip }, async () => {
  process.env.AUTO_APPROVE = 'true';
  try {
    uploads = ['vid130', 'vid124', 'vid123', ...uploads]; // 130: trailer, 124: battle, 123: battle
    const { results } = await collector.runCollector();
    assert.equal(results[0].newVideos, 3);
    assert.equal(results[0].approved, 2);
    const { rows } = await db.query(
      `SELECT youtube_video_id, parse_status FROM videos WHERE youtube_video_id IN ('vid130', 'vid124', 'vid123') ORDER BY 1`,
    );
    assert.deepEqual(rows.map((r) => r.parse_status), ['approved', 'approved', 'not_battle']);
    const battles = await db.query(`SELECT count(*)::int AS n FROM battles b JOIN videos v ON v.id = b.video_id WHERE v.youtube_video_id IN ('vid123', 'vid124')`);
    assert.equal(battles.rows[0].n, 2);
    // Earlier parsed videos (not from this run) are left alone.
    const old = await db.query(`SELECT parse_status FROM videos WHERE youtube_video_id = 'vid001'`);
    assert.equal(old.rows[0].parse_status, 'parsed');
  } finally {
    process.env.AUTO_APPROVE = 'false';
  }
});

test('Shorts are filed as not battles, even with a battle title', { skip }, async () => {
  process.env.AUTO_APPROVE = 'true';
  try {
    uploads = ['vid133', ...uploads]; // 133: battle-style title, 45 seconds long
    const { results } = await collector.runCollector();
    assert.equal(results[0].newVideos, 1);
    assert.equal(results[0].approved, 0);
    const { rows } = await db.query(`SELECT parse_status, duration_seconds FROM videos WHERE youtube_video_id = 'vid133'`);
    assert.deepEqual(rows[0], { parse_status: 'not_battle', duration_seconds: 45 });
  } finally {
    process.env.AUTO_APPROVE = 'false';
  }
});
