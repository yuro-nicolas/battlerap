// Automatic YouTube matching for music tracks (full songs for everyone).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const DB = process.env.TEST_DATABASE_URL;
const skip = !DB && 'set TEST_DATABASE_URL to run';
let server, base, db, yt, m;
const searches = [];

const req = async (method, path, body) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json().catch(() => null) };
};

// What the stand-in YouTube "finds" for each search.
const VIDEOS = {
  tTopic00001: { title: 'Truce', channel: 'Apoc - Topic', dur: 'PT3M37S' },
  tLive000001: { title: 'Apoc - Truce (Live at Tanghalan)', channel: 'Apoc', dur: 'PT3M50S' },
  tCover00001: { title: 'Truce cover by Juan', channel: 'Juan Covers', dur: 'PT3M35S' },
  iWrong00001: { title: 'Intro to Rap Battles', channel: 'Random', dur: 'PT10M' },
  bMusicVid01: { title: 'Apoc - Bagsak (Official Music Video)', channel: 'Apoc', dur: 'PT4M02S' },
  bNoEmbed001: { title: 'Bagsak', channel: 'Apoc - Topic', dur: 'PT3M58S', embeddable: false },
};
const RESULTS = { truce: ['tLive000001', 'tCover00001', 'tTopic00001'], intro: ['iWrong00001'], bagsak: ['bNoEmbed001', 'bMusicVid01'] };

before(async () => {
  if (skip) return;
  process.env.DATABASE_URL = DB;
  delete process.env.ADMIN_PASSWORD_HASH;
  process.env.NODE_ENV = 'test';
  process.env.YOUTUBE_API_KEY = 'test-key';
  process.env.YT_MATCH_DAILY_UNITS = String(101 * 4);
  yt = createServer((rq, rs) => {
    const url = new URL(rq.url, 'http://x');
    rs.setHeader('content-type', 'application/json');
    if (url.pathname === '/search') {
      const q = url.searchParams.get('q');
      searches.push(q);
      const key = Object.keys(RESULTS).find((k) => q.toLowerCase().includes(k));
      return rs.end(JSON.stringify({ items: (RESULTS[key] || []).map((id) => ({ id: { videoId: id } })) }));
    }
    if (url.pathname === '/videos') {
      const ids = url.searchParams.get('id').split(',');
      return rs.end(JSON.stringify({ items: ids.map((id) => ({
        id,
        snippet: { title: VIDEOS[id].title, channelTitle: VIDEOS[id].channel, channelId: 'UCx', thumbnails: {} },
        contentDetails: { duration: VIDEOS[id].dur },
        status: { embeddable: VIDEOS[id].embeddable !== false, privacyStatus: 'public' },
      })) }));
    }
    rs.statusCode = 404;
    rs.end('{}');
  }).listen(0);
  await new Promise((r) => yt.once('listening', r));
  process.env.YOUTUBE_API_BASE = `http://127.0.0.1:${yt.address().port}`;

  db = await import('../src/db.js');
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'));
  m = await import('../src/ytmatch.js');
  const { createApp } = await import('../server/app.js');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (skip) return;
  server.close();
  yt.close();
  await db.pool.end();
});

test('scoring: prefers the official upload, skips live versions, covers and wrong lengths', () => {
  return import('../src/ytmatch.js').then(({ scoreCandidate, pickVideo }) => {
    const track = { title: 'Truce (feat. Shernan)', artist: '', release_artist: 'Apoc', length_ms: 217000 };
    const c = (o, rank = 0) => ({ embeddable: true, public: true, rank, description: '', ...o });
    assert.equal(scoreCandidate(track, c({ title: 'Apoc - Truce (Live)', channelTitle: 'Apoc', durationSeconds: 217 })), null);
    assert.equal(scoreCandidate(track, c({ title: 'Truce', channelTitle: 'Juan Covers', durationSeconds: 217 })), null, 'artist must appear');
    assert.equal(scoreCandidate(track, c({ title: 'Truce', channelTitle: 'Apoc - Topic', durationSeconds: 300 })), null, 'length far off');
    assert.equal(scoreCandidate(track, c({ title: 'Truce', channelTitle: 'Apoc - Topic', durationSeconds: 217, embeddable: false })), null);
    const best = pickVideo(track, [
      c({ id: 'mv', title: 'Apoc - Truce ft. Shernan (Official Music Video)', channelTitle: 'Apoc Official', durationSeconds: 240 }, 0),
      c({ id: 'topic', title: 'Truce', channelTitle: 'Apoc - Topic', durationSeconds: 218 }, 1),
    ]);
    assert.equal(best.id, 'topic');
    // A track called "Live" isn't rejected for having "live" in the title.
    assert.ok(scoreCandidate({ title: 'Live Forever', release_artist: 'Apoc' }, c({ title: 'Apoc - Live Forever', channelTitle: 'Apoc', durationSeconds: 200 })) >= m.MIN_SCORE);
  });
});

test('matching fills empty tracks, marks them automatic, keeps hand-added links, and keeps to the budget', { skip }, async () => {
  const rel = await req('POST', '/api/admin/music/releases', {
    title: 'Kings Road', kind: 'album', artist: 'Apoc', tracks: [
      { title: 'Intro' },
      { title: 'Truce', artist: 'Shernan', length_ms: 217000 },
      { title: 'Bagsak' },
      { title: 'Mine', youtube_url: 'https://youtu.be/handpicked1' },
    ],
  });
  assert.equal(rel.status, 201, JSON.stringify(rel.body));

  const r = await req('POST', `/api/admin/music/releases/${rel.body.id}/match-youtube`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.checked, r.body.found], [3, 2]);
  assert.equal(searches.length, 3, 'never searches for tracks that already have a video');
  assert.ok(searches.some((q) => q === 'Apoc Truce'));

  let saved = (await req('GET', `/api/admin/music/releases/${rel.body.id}`)).body;
  assert.deepEqual(saved.tracks.map((t) => [t.title, t.youtube_id, t.youtube_auto]), [
    ['Intro', null, false], ['Truce', 'tTopic00001', true], ['Bagsak', 'bMusicVid01', true], ['Mine', 'handpicked1', false],
  ]);
  assert.ok(saved.tracks[0].youtube_checked_at, 'no-match is remembered so it isn’t searched every hour');

  // Saving the release keeps the automatic mark; changing the link by hand clears it.
  const tracks = saved.tracks.map((t) => ({ ...t }));
  tracks[2] = { ...tracks[2], youtube_url: 'https://youtu.be/myownpick12', youtube_auto: false };
  const put = await req('PUT', `/api/admin/music/releases/${rel.body.id}`, { ...saved, tracks });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  saved = (await req('GET', `/api/admin/music/releases/${rel.body.id}`)).body;
  assert.deepEqual(saved.tracks.map((t) => t.youtube_auto), [false, true, false, false]);

  // The public page plays YouTube for these tracks.
  const pub = (await req('GET', `/api/public/releases/${saved.slug}`)).body;
  assert.equal(pub.tracks[1].youtube_id, 'tTopic00001');

  // Budget: 4 searches a day, 3 used. The hourly job does one more, then stops.
  const budget = (await req('GET', '/api/admin/music/youtube-budget')).body;
  assert.deepEqual([budget.used, budget.searchesLeft], [303, 1]);
  await db.query(`INSERT INTO releases (slug, title, artist) VALUES ('more', 'More', 'Apoc')`);
  await db.query(`INSERT INTO tracks (release_id, position, title) SELECT id, g, 'Song ' || g FROM releases, generate_series(1, 3) g WHERE slug = 'more'`);
  const hourly = await m.matchTracks({ limit: 5 });
  assert.equal(hourly.checked, 1);
  assert.equal(hourly.stopped, 'daily budget used');
  assert.equal(searches.length, 4);
  // Checked tracks wait 30 days before being searched again.
  process.env.YT_MATCH_DAILY_UNITS = '10000';
  const again = await m.matchTracks({ limit: 50 });
  assert.equal(again.checked, 2, 'only the two never-checked songs');
});
