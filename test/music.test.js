// Music: crews, releases, credits linking to emcees, Spotify links, images.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const DB = process.env.TEST_DATABASE_URL;
const skip = !DB && 'set TEST_DATABASE_URL to run';
let server, base, db, oembed;

const req = async (method, path, body, type = 'application/json') => {
  const res = await fetch(base + path, { method, headers: { 'content-type': type }, body: body == null ? undefined : type === 'application/json' ? JSON.stringify(body) : body });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5f1e8d00000000049454e44ae426082', 'hex');

before(async () => {
  if (skip) return;
  process.env.DATABASE_URL = DB;
  delete process.env.ADMIN_PASSWORD_HASH;
  process.env.NODE_ENV = 'test';
  // Stand-in for Spotify's oEmbed endpoint.
  oembed = createServer((rq, rs) => {
    const url = new URL(rq.url, 'http://x').searchParams.get('url');
    rs.setHeader('content-type', 'application/json');
    rs.end(JSON.stringify({ title: url.includes('album') ? 'Kings Road' : 'A Song', thumbnail_url: 'https://image-cdn.example/cover.jpg' }));
  }).listen(0);
  await new Promise((r) => oembed.once('listening', r));
  process.env.SPOTIFY_OEMBED_BASE = `http://127.0.0.1:${oembed.address().port}`;
  db = await import('../src/db.js');
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'));
  await db.query(`INSERT INTO leagues (name, slug) VALUES ('FlipTop', 'fliptop')`);
  await db.query(`INSERT INTO sources (league_id, channel_id, uploads_playlist_id) VALUES (1, 'UCa', 'UUa')`);
  const { tx, approveVideo } = await import('../server/services.js');
  const { rows: [v] } = await db.query(
    `INSERT INTO videos (youtube_video_id, source_id, title, published_at, parse_status) VALUES ('vid00000001', 1, 'Apoc vs Shernan', '2026-01-01', 'parsed') RETURNING id`);
  await tx((c) => approveVideo(c, v.id, { sides: [['Apoc'], ['Shernan']] }));
  // Shernan also records as "Shernan the Great".
  await db.query(`INSERT INTO emcee_aliases (emcee_id, alias, normalized_alias) SELECT id, 'Shernan the Great', 'shernanthegreat' FROM emcees WHERE slug = 'shernan'`);
  const { createApp } = await import('../server/app.js');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (skip) return;
  server.close();
  oembed.close();
  await db.pool.end();
});

test('credits and Spotify links are understood', { skip }, async () => {
  const { splitCredits, spotifyLink } = await import('../server/music.js');
  assert.deepEqual(splitCredits('Loonie feat. Abra & Ron Henley, Shehyee x Smugglaz'), ['Loonie', 'Abra', 'Ron Henley', 'Shehyee', 'Smugglaz']);
  assert.equal(spotifyLink('https://open.spotify.com/intl-fil/album/4aawyAB9vmqN3uQ7FjRGTy?si=x'), 'https://open.spotify.com/album/4aawyAB9vmqN3uQ7FjRGTy');
  assert.equal(spotifyLink('spotify:track:11dFghVXANMlKmJXsNCbNl'), 'https://open.spotify.com/track/11dFghVXANMlKmJXsNCbNl');
  assert.equal(spotifyLink('https://example.com/album/1'), undefined);
  assert.equal(spotifyLink(''), null);
});

test('crews: saving, members linking to emcees, checks', { skip }, async () => {
  assert.equal((await req('POST', '/api/admin/music/crews', { name: '' })).status, 400);
  assert.equal((await req('POST', '/api/admin/music/crews', { name: 'X', members: [{ name: 'A', since: 2020, until: 2010 }] })).status, 400);
  const made = await req('POST', '/api/admin/music/crews', {
    name: 'Demo Records', kind: 'label', founded_year: 2012, hometown: 'Mabalacat, Pampanga', description: 'A label.',
    links: { facebook: 'https://facebook.com/demo' },
    members: [{ name: 'apoc', role: 'Founder', since: 2012 }, { name: 'Shernan the Great', role: 'Artist' }, { name: 'DJ Someone', role: 'Producer' }],
  });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.equal(made.body.slug, 'demo-records');
  const page = (await req('GET', '/api/public/crews/demo-records')).body;
  assert.equal(page.region, 'Pampanga');
  assert.deepEqual(page.members.map((m) => [m.name, m.emcee?.slug ?? null]), [['apoc', 'apoc'], ['Shernan the Great', 'shernan'], ['DJ Someone', null]]);
  assert.equal(page.members[0].emcee.name, 'Apoc', 'shown by their battle name');
  assert.equal(page.members[0].emcee.battles, 1);
});

test('releases: tracks, credits, covers and where they show up', { skip }, async () => {
  assert.equal((await req('POST', '/api/admin/music/releases', { title: 'X', artist: 'Y', spotify_url: 'https://example.com/album/1' })).status, 400);
  assert.equal((await req('POST', '/api/admin/music/releases', { title: 'X', artist: 'Y', tracks: [{ title: 'T', spotify_url: 'https://open.spotify.com/album/4aawyAB9vmqN3uQ7FjRGTy' }] })).status, 400, 'a track needs a track link');
  assert.equal((await req('POST', '/api/admin/music/releases', { title: 'X', artist: 'Y', tracks: [{ title: 'T', youtube_url: 'https://example.com' }] })).status, 400);

  const info = (await req('GET', `/api/admin/music/spotify-info?url=${encodeURIComponent('https://open.spotify.com/album/4aawyAB9vmqN3uQ7FjRGTy')}`)).body;
  assert.deepEqual(info, { title: 'Kings Road', cover_url: 'https://image-cdn.example/cover.jpg', spotify_url: 'https://open.spotify.com/album/4aawyAB9vmqN3uQ7FjRGTy' });

  const album = await req('POST', '/api/admin/music/releases', {
    title: info.title, kind: 'album', year: 2020, artist: 'Demo Records', spotify_url: info.spotify_url, cover_url: info.cover_url,
    tracks: [{ title: 'Intro' }, { title: 'Cypher', artist: 'Apoc feat. Shernan the Great', spotify_url: 'https://open.spotify.com/track/11dFghVXANMlKmJXsNCbNl', youtube_url: 'https://youtu.be/dQw4w9WgXcQ' }],
  });
  assert.equal(album.status, 201, JSON.stringify(album.body));
  const single = await req('POST', '/api/admin/music/releases', { title: 'Solo', kind: 'single', year: 2023, artist: 'Apoc', tracks: [{ title: 'Solo', youtube_url: 'https://www.youtube.com/watch?v=abcdefghijk' }] });
  assert.equal(single.body.slug, 'apoc-solo');

  const rel = (await req('GET', `/api/public/releases/${album.body.slug}`)).body;
  assert.equal(rel.cover, 'https://image-cdn.example/cover.jpg');
  assert.deepEqual(rel.artists.map((a) => a.link?.type), ['crew']);
  assert.deepEqual(rel.tracks[1].artists.map((a) => a.link?.slug), ['apoc', 'shernan']);
  assert.equal(rel.tracks[0].artists, null);

  // The single's cover falls back to its YouTube thumbnail.
  assert.equal((await req('GET', '/api/public/releases/apoc-solo')).body.cover, 'https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg');

  const apoc = (await req('GET', '/api/public/emcees/apoc')).body;
  assert.deepEqual(apoc.music.releases.map((r) => r.title), ['Solo']);
  assert.deepEqual(apoc.music.features.map((f) => f.title), ['Cypher']);
  assert.deepEqual(apoc.music.crews.map((c) => [c.name, c.role]), [['Demo Records', 'Founder']]);
  // Recording under another name still counts.
  assert.deepEqual((await req('GET', '/api/public/emcees/shernan')).body.music.features.map((f) => f.title), ['Cypher']);

  const crew = (await req('GET', '/api/public/crews/demo-records')).body;
  assert.deepEqual(crew.releases.map((r) => r.title), ['Kings Road']);
  assert.deepEqual(crew.member_releases.map((r) => r.title), ['Solo']);
  const music = (await req('GET', '/api/public/music')).body;
  assert.deepEqual(music.releases.map((r) => [r.title, r.playable]), [['Solo', 1], ['Kings Road', 1]]);
});

test('uploaded covers and crew images are served and replace the others', { skip }, async () => {
  const { rows: [r] } = await db.query(`SELECT id, slug FROM releases WHERE title = 'Kings Road'`);
  assert.equal((await req('PUT', `/api/admin/music/releases/${r.id}/cover`, Buffer.from('nope'), 'image/png')).status, 400);
  const up = await req('PUT', `/api/admin/music/releases/${r.id}/cover`, PNG, 'image/png');
  assert.equal(up.body.url, `/media/releases/${r.slug}?v=1`);
  const img = await fetch(base + up.body.url);
  assert.equal(img.headers.get('content-type'), 'image/png');
  assert.equal((await req('GET', `/api/public/releases/${r.slug}`)).body.cover, up.body.url);

  const { rows: [c] } = await db.query(`SELECT id FROM crews WHERE slug = 'demo-records'`);
  const ci = await req('PUT', `/api/admin/music/crews/${c.id}/image`, PNG, 'image/png');
  assert.equal(ci.body.url, '/media/crews/demo-records?v=1');
  assert.equal((await req('GET', '/api/public/music')).body.crews[0].image_url, ci.body.url);
  await req('DELETE', `/api/admin/music/crews/${c.id}/image`);
  assert.equal((await fetch(`${base}/media/crews/demo-records`)).status, 404);
});

test('deleting', { skip }, async () => {
  const { rows: [r] } = await db.query(`SELECT id FROM releases WHERE slug = 'apoc-solo'`);
  assert.equal((await req('DELETE', `/api/admin/music/releases/${r.id}`)).status, 200);
  assert.equal((await req('GET', '/api/public/releases/apoc-solo')).status, 404);
  const { rows: [c] } = await db.query(`SELECT id FROM crews WHERE slug = 'demo-records'`);
  assert.equal((await req('DELETE', `/api/admin/music/crews/${c.id}`)).status, 200);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM crew_members')).rows[0].n, 0);
});

test('music pages answer 200 with their own previews, and are in the sitemap', { skip }, async () => {
  const { metaFor } = await import('../server/meta.js');
  await req('POST', '/api/admin/music/crews', { name: 'Preview Crew', kind: 'group', members: [{ name: 'Apoc' }] });
  await req('POST', '/api/admin/music/releases', { title: 'Tape', kind: 'mixtape', year: 2021, artist: 'Preview Crew', tracks: [{ title: 'A', youtube_url: 'https://youtu.be/abcdefghijk' }] });
  const crew = await metaFor('/crews/preview-crew', base);
  assert.equal(crew.title, 'Preview Crew');
  assert.match(crew.description, /With Apoc/);
  const rel = await metaFor('/releases/preview-crew-tape', base);
  assert.equal(rel.title, 'Tape by Preview Crew');
  assert.equal(rel.image, 'https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg');
  assert.equal((await metaFor('/music', base)).notFound, undefined);
  assert.equal((await metaFor('/crews/nobody', base)).notFound, true);
  const { sitemapXml } = await import('../server/sitemap.js');
  const xml = await sitemapXml(base);
  assert.ok(xml.includes(`${base}/crews/preview-crew<`) && xml.includes(`${base}/releases/preview-crew-tape<`) && xml.includes(`${base}/music<`));
});
