// Emcee profiles: bio, hometown, links and photos.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const DB = process.env.TEST_DATABASE_URL;
const skip = !DB && 'set TEST_DATABASE_URL to run';
let server, base, db, ids;

const req = async (method, path, body, type = 'application/json') => {
  const res = await fetch(base + path, { method, headers: { 'content-type': type }, body: body == null ? undefined : type === 'application/json' ? JSON.stringify(body) : body });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, body: json, headers: res.headers, raw: text };
};
// The smallest valid PNG: 1 × 1 pixel.
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5f1e8d00000000049454e44ae426082', 'hex');

before(async () => {
  if (skip) return;
  process.env.DATABASE_URL = DB;
  delete process.env.ADMIN_PASSWORD_HASH;
  process.env.NODE_ENV = 'test';
  db = await import('../src/db.js');
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'));
  await db.query(`INSERT INTO leagues (name, slug) VALUES ('FlipTop', 'fliptop')`);
  await db.query(`INSERT INTO sources (league_id, channel_id, uploads_playlist_id) VALUES (1, 'UCa', 'UUa')`);
  const { tx, approveVideo } = await import('../server/services.js');
  const { rows: [v] } = await db.query(
    `INSERT INTO videos (youtube_video_id, source_id, title, published_at, parse_status) VALUES ('vid00000001', 1, 'Apoc vs Shernan', '2026-01-01', 'parsed') RETURNING id`);
  await tx((c) => approveVideo(c, v.id, { sides: [['Apoc'], ['Shernan']] }));
  ids = Object.fromEntries((await db.query('SELECT slug, id FROM emcees')).rows.map((r) => [r.slug, r.id]));
  const { createApp } = await import('../server/app.js');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (skip) return;
  server.close();
  await db.pool.end();
});

test('saving a profile checks what it gets', { skip }, async () => {
  const id = ids.apoc;
  assert.equal((await req('PUT', `/api/admin/emcees/${id}/profile`, { active_since: 1975 })).status, 400);
  assert.equal((await req('PUT', `/api/admin/emcees/${id}/profile`, { links: { facebook: 'facebook.com/apoc' } })).status, 400);
  assert.equal((await req('PUT', `/api/admin/emcees/${id}/profile`, { bio: 'x'.repeat(1501) })).status, 400);
  const ok = await req('PUT', `/api/admin/emcees/${id}/profile`, {
    bio: 'First paragraph.\n\nSecond.', hometown: 'Mabalacat, Pampanga', active_since: 2012,
    links: { facebook: 'https://facebook.com/apoc', instagram: '', spotify: 'https://open.spotify.com/artist/x', bogus: 'https://x' },
    photo_credit: 'FlipTop',
  });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const page = (await req('GET', '/api/public/emcees/apoc')).body;
  assert.equal(page.bio, 'First paragraph.\n\nSecond.');
  assert.equal(page.hometown, 'Mabalacat');
  assert.equal(page.region, 'Pampanga');
  assert.equal(page.active_since, 2012);
  assert.deepEqual(page.links, { facebook: 'https://facebook.com/apoc', spotify: 'https://open.spotify.com/artist/x' });
  assert.equal(page.photo_url, null);

  // A town that isn't on the list is fine for a profile; it just has no map spot.
  assert.equal((await req('PUT', `/api/admin/emcees/${ids.shernan}/profile`, { hometown: 'Tondo, Manila' })).status, 200);
  const sh = (await req('GET', '/api/public/emcees/shernan')).body;
  assert.equal(sh.hometown, 'Tondo');
  assert.equal(sh.region, 'Manila');
  assert.equal(sh.lat, null);
});

test('photos are uploaded, served with long caching, and shown everywhere', { skip }, async () => {
  const id = ids.apoc;
  assert.equal((await req('PUT', `/api/admin/emcees/${id}/photo`, Buffer.from('not an image'), 'image/png')).status, 400);
  assert.equal((await req('PUT', `/api/admin/emcees/${id}/photo`, Buffer.alloc(1200 * 1024, 1), 'image/jpeg')).status, 413);
  const up = await req('PUT', `/api/admin/emcees/${id}/photo`, PNG, 'image/png');
  assert.equal(up.status, 200, JSON.stringify(up.body));
  assert.equal(up.body.photo_url, '/media/emcees/apoc?v=1');

  const img = await fetch(base + up.body.photo_url);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/png');
  assert.match(img.headers.get('cache-control'), /immutable/);
  assert.deepEqual(Buffer.from(await img.arrayBuffer()), PNG);

  const again = await req('PUT', `/api/admin/emcees/${id}/photo`, PNG, 'image/png');
  assert.equal(again.body.photo_url, '/media/emcees/apoc?v=2', 'a new photo gets a new address');

  assert.equal((await req('GET', '/api/public/emcees/apoc')).body.photo_url, '/media/emcees/apoc?v=2');
  const list = (await req('GET', '/api/public/emcees')).body;
  assert.equal((list.items ?? list).find((e) => e.slug === 'apoc').photo_url, '/media/emcees/apoc?v=2');
  assert.equal((await req('GET', '/api/public/search?q=apoc')).body.emcees[0].photo_url, '/media/emcees/apoc?v=2');
  assert.equal((await req('GET', '/api/public/compare?a=apoc&b=shernan')).body.a.photo_url, '/media/emcees/apoc?v=2');
  assert.equal((await fetch(`${base}/media/emcees/shernan`)).status, 404);
});

test('merging a duplicate keeps its profile and photo when the kept emcee has none', { skip }, async () => {
  const { tx, mergeEmcees } = await import('../server/services.js');
  // Apoc and Shernan battled each other, so merge a separate duplicate instead.
  const { rows: [dupe] } = await db.query(`INSERT INTO emcees (display_name, slug) VALUES ('Apok', 'apok') RETURNING id`);
  await db.query(`INSERT INTO emcee_aliases (emcee_id, alias, normalized_alias) VALUES ($1, 'Apok', 'apok')`, [dupe.id]);
  await tx((c) => mergeEmcees(c, dupe.id, ids.apoc));
  const { rows: [kept] } = await db.query('SELECT bio, photo_version, links FROM emcees WHERE id = $1', [dupe.id]);
  assert.equal(kept.bio, 'First paragraph.\n\nSecond.');
  assert.equal(kept.photo_version, 2);
  assert.equal(kept.links.facebook, 'https://facebook.com/apoc');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM emcee_photos WHERE emcee_id = $1', [dupe.id])).rows[0].n, 1);
});

test('removing a photo', { skip }, async () => {
  const { rows: [e] } = await db.query(`SELECT id, slug FROM emcees WHERE slug = 'apok'`);
  assert.equal((await req('DELETE', `/api/admin/emcees/${e.id}/photo`)).status, 200);
  assert.equal((await fetch(`${base}/media/emcees/apok`)).status, 404);
  assert.equal((await db.query('SELECT photo_version FROM emcees WHERE id = $1', [e.id])).rows[0].photo_version, 0);
});
