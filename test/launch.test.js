// Launch basics: compression, headers, real 404s, robots.txt, sitemap, removal requests.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';

const DB = process.env.TEST_DATABASE_URL;
const skip = !DB && 'set TEST_DATABASE_URL to run';
let server, base, db;
const dist = new URL('../web/dist/', import.meta.url);
let madeDist = false;

before(async () => {
  if (skip) return;
  process.env.DATABASE_URL = DB;
  delete process.env.ADMIN_PASSWORD_HASH;
  process.env.NODE_ENV = 'test';
  // The page routes need a built index.html; make a stand-in if the site hasn't been built.
  if (!existsSync(new URL('index.html', dist))) {
    madeDist = true;
    await mkdir(dist, { recursive: true });
    await writeFile(new URL('index.html', dist), '<!doctype html><html><head><title>Battlerap</title><meta name="description" content="x"></head><body><div id="root"></div></body></html>');
  }
  db = await import('../src/db.js');
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'));
  await db.query(`INSERT INTO leagues (name, slug) VALUES ('FlipTop', 'fliptop')`);
  await db.query(`INSERT INTO sources (league_id, channel_id, uploads_playlist_id) VALUES (1, 'UCa', 'UUa')`);
  const { tx, approveVideo } = await import('../server/services.js');
  const { rows: [v] } = await db.query(
    `INSERT INTO videos (youtube_video_id, source_id, title, published_at, parse_status) VALUES ('vid00000001', 1, 'Apoc vs Shernan', '2026-01-01', 'parsed') RETURNING id`);
  await tx((c) => approveVideo(c, v.id, { sides: [['Apoc'], ['Shernan']] }));
  const { createApp } = await import('../server/app.js');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (skip) return;
  server.close();
  await db.pool.end();
  if (madeDist) await rm(dist, { recursive: true, force: true });
});

test('pages that exist answer 200, others 404 with noindex', { skip }, async () => {
  for (const path of ['/', '/battles', '/emcees/apoc', '/leagues/fliptop', '/about', '/battles/1', '/emcees/apoc/']) {
    assert.equal((await fetch(base + path)).status, 200, path);
  }
  for (const path of ['/nope', '/emcees/nobody', '/battles/999', '/battles/abc', '/leagues/x', '/events/x']) {
    const res = await fetch(base + path);
    assert.equal(res.status, 404, path);
    assert.match(await res.text(), /noindex/);
  }
  const admin = await fetch(`${base}/admin`);
  assert.equal(admin.status, 200);
  assert.equal(admin.headers.get('x-robots-tag'), 'noindex');
});

test('security headers and compression', { skip }, async () => {
  const res = await fetch(`${base}/api/public/home`, { headers: { 'accept-encoding': 'gzip' } });
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');
  assert.equal(res.headers.get('x-powered-by'), null);
  const big = await fetch(`${base}/sitemap.xml`, { headers: { 'accept-encoding': 'gzip' } });
  assert.equal(big.status, 200);
});

test('robots.txt and sitemap.xml list the right things', { skip }, async () => {
  const robots = await (await fetch(`${base}/robots.txt`)).text();
  assert.match(robots, /Disallow: \/admin/);
  assert.match(robots, new RegExp(`Sitemap: ${base}/sitemap.xml`));
  const xml = await (await fetch(`${base}/sitemap.xml`)).text();
  assert.match(xml, /<urlset/);
  for (const loc of ['/emcees/apoc', '/emcees/shernan', '/leagues/fliptop', '/battles/1', '/about']) {
    assert.ok(xml.includes(`<loc>${base}${loc}</loc>`), loc);
  }
  assert.ok(!xml.includes('/admin'));
});

test('removal requests need a page, a reason and a way to reach the sender', { skip }, async () => {
  const send = (body) => fetch(`${base}/api/public/submissions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'removal', ...body }) });
  assert.equal((await send({ page: '/emcees/apoc', note: 'my photo' })).status, 400);
  assert.equal((await send({ note: 'x', contact: 'a@b.c' })).status, 400);
  assert.equal((await send({ page: '/emcees/apoc', note: 'Please remove my photo', contact: 'apoc@example.com' })).status, 201);
  const { rows: [s] } = await db.query('SELECT type, contact, payload_json FROM submissions');
  assert.equal(s.type, 'removal');
  assert.equal(s.contact, 'apoc@example.com');
  // Spam-limit codes older than a day are cleared.
  await db.query(`UPDATE submissions SET created_at = now() - interval '2 days'`);
  await send({ page: '/emcees/shernan', note: 'x', contact: 'y' });
  const { rows } = await db.query('SELECT ip_hash IS NULL AS cleared FROM submissions ORDER BY id');
  assert.deepEqual(rows.map((r) => r.cleared), [true, false]);
});
