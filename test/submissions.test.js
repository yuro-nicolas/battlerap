// Community submissions: the public form, the spam guards, and accepting from the admin inbox.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const DB = process.env.TEST_DATABASE_URL;
const skip = !DB && 'set TEST_DATABASE_URL to run';
let server, yt, base, db;

const post = async (path, body) => {
  const res = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
  return { status: res.status, body: await res.json() };
};
const get = async (path) => (await fetch(base + path)).json();

before(async () => {
  if (skip) return;
  process.env.DATABASE_URL = DB;
  delete process.env.ADMIN_PASSWORD_HASH; // admin opens without a login from this computer
  process.env.NODE_ENV = 'test';
  process.env.YOUTUBE_API_KEY = 'test';
  // Stand-in for YouTube's videos endpoint.
  yt = createServer((req, res) => {
    const id = new URL(req.url, 'http://x').searchParams.get('id');
    const items = id === 'NEWVIDEO001' ? [{
      id, snippet: { title: 'FlipTop - Alpha vs Bravo', channelId: 'UCflip', publishedAt: '2026-11-01T00:00:00Z', thumbnails: {} },
      statistics: { viewCount: '1234' }, contentDetails: { duration: 'PT20M' },
    }] : [];
    res.setHeader('content-type', 'application/json').end(JSON.stringify({ items }));
  }).listen(0);
  await new Promise((r) => yt.once('listening', r));
  process.env.YOUTUBE_API_BASE = `http://127.0.0.1:${yt.address().port}`;

  db = await import('../src/db.js');
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'));
  await db.query(`INSERT INTO leagues (name, slug) VALUES ('FlipTop', 'fliptop'), ('Motus', 'motus')`);
  await db.query(`INSERT INTO sources (league_id, channel_id, uploads_playlist_id) VALUES (2, 'UCflip', 'UUflip')`);
  const { tx, approveVideo } = await import('../server/services.js');
  const { rows: [v] } = await db.query(
    `INSERT INTO videos (youtube_video_id, source_id, title, published_at, parse_status)
     VALUES ('OLDVIDEO001', 1, 'Motus - Charlie vs Delta', '2026-01-01', 'parsed') RETURNING id`);
  await tx((c) => approveVideo(c, v.id, { sides: [['Charlie'], ['Delta']] }));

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

test('YouTube links of every common shape are understood', { skip }, async () => {
  const { parseVideoId } = await import('../src/youtube.js');
  for (const link of ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10', 'youtu.be/dQw4w9WgXcQ', 'https://m.youtube.com/shorts/dQw4w9WgXcQ', 'https://youtube.com/live/dQw4w9WgXcQ?si=x', 'dQw4w9WgXcQ']) {
    assert.equal(parseVideoId(link), 'dQw4w9WgXcQ', link);
  }
  assert.equal(parseVideoId('https://facebook.com/watch?v=dQw4w9WgXcQ'), null);
  assert.equal(parseVideoId('hello'), null);
});

test('the public form checks what it gets', { skip }, async () => {
  assert.equal((await post('/api/public/submissions', { type: 'battle', url: 'not a link' })).status, 400);
  const dupe = await post('/api/public/submissions', { type: 'battle', url: 'https://youtu.be/OLDVIDEO001' });
  assert.equal(dupe.status, 409);
  assert.ok(dupe.body.battleId, 'points to the battle that is already there');
  assert.equal((await post('/api/public/submissions', { type: 'battle', url: 'https://youtu.be/NEWVIDEO001', names: 'just one name' })).status, 400);
  assert.equal((await post('/api/public/submissions', { type: 'other', note: '   ' })).status, 400);
  assert.equal((await post('/api/public/submissions', { type: 'result', battle_id: 1, winner_side: 5 })).status, 400);
  assert.equal((await post('/api/public/submissions', { type: 'result', battle_id: 1, winner_side: 1, proof_url: 'javascript:x' })).status, 400);

  // Bots that fill the hidden field get a fake success and nothing is saved.
  assert.equal((await post('/api/public/submissions', { type: 'other', note: 'buy now', website: 'spam.example' })).status, 201);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM submissions')).rows[0].n, 0);
});

test('accepting from the inbox applies each kind of submission', { skip }, async () => {
  const charlie = (await get('/api/public/emcees/charlie')).slug;
  assert.equal(charlie, 'charlie');
  for (const body of [
    { type: 'battle', url: 'https://www.youtube.com/watch?v=NEWVIDEO001', names: 'Alpha vs Bravo', league: 'fliptop', contact: 'fb.com/fan' },
    { type: 'result', battle_id: 1, winner_side: 2 },
    { type: 'name', emcee: 'charlie', new_name: 'Charlie Z', note: 'his page says so' },
    { type: 'other', battle_id: 1, note: 'wrong date' },
  ]) assert.equal((await post('/api/public/submissions', body)).status, 201, body.type);

  const inbox = await get('/api/admin/submissions');
  assert.equal(inbox.length, 4);
  assert.deepEqual((await get('/api/admin/submissions/counts')), { pending: 4 });
  const byKind = Object.fromEntries(inbox.map((s) => [s.type === 'correction' ? s.payload.kind : s.type, s]));
  assert.equal(byKind.result.sides.length, 2);
  assert.equal(byKind.name.emcee_name, 'Charlie');

  // The channel belongs to Motus, so that wins over the league the fan picked.
  const added = await post(`/api/admin/submissions/${byKind.battle.id}/accept`, { names: 'Alpha vs Bravo' });
  assert.equal(added.status, 200, JSON.stringify(added.body));
  const battle = await get(`/api/public/battles/${added.body.applied.battle_id}`);
  assert.equal(battle.league, 'Motus');
  assert.deepEqual(battle.sides.map((s) => s.members[0].name), ['Alpha', 'Bravo']);

  assert.equal((await post(`/api/admin/submissions/${byKind.result.id}/accept`, {})).status, 200);
  assert.equal((await get('/api/public/battles/1')).winner_side, 2);

  assert.equal((await post(`/api/admin/submissions/${byKind.name.id}/accept`, {})).status, 200);
  assert.equal((await get('/api/public/emcees/charlie')).name, 'Charlie Z'); // same address, so shared links keep working

  assert.equal((await post(`/api/admin/submissions/${byKind.other.id}/dismiss`, { note: 'date is right' })).status, 200);
  assert.equal((await post(`/api/admin/submissions/${byKind.other.id}/accept`, {})).status, 409, 'cannot handle twice');

  assert.deepEqual(await get('/api/admin/submissions/counts'), { approved: 3, rejected: 1 });
  const { rows } = await db.query(`SELECT action FROM audit_log WHERE entity = 'submission' ORDER BY id`);
  assert.deepEqual(rows.map((r) => r.action), ['accept_submission', 'accept_submission', 'accept_submission', 'dismiss_submission']);
});

test('a video that is gone can only be dismissed', { skip }, async () => {
  assert.equal((await post('/api/public/submissions', { type: 'battle', url: 'https://youtu.be/GONEVIDEO01' })).status, 201);
  const [sub] = await get('/api/admin/submissions');
  const res = await post(`/api/admin/submissions/${sub.id}/accept`, {});
  assert.equal(res.status, 400);
  assert.match(res.body.error, /private, deleted/);
});

test('one person can only send so much per hour', { skip }, async () => {
  let last;
  for (let i = 0; i < 6; i += 1) last = await post('/api/public/submissions', { type: 'other', note: `message ${i}` });
  assert.equal(last.status, 429);
});
