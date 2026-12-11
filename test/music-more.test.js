// Collaborations, MusicBrainz import, and music suggestions.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const DB = process.env.TEST_DATABASE_URL;
const skip = !DB && 'set TEST_DATABASE_URL to run';
let server, base, db, mbServer;
const mbCalls = [];
const ARTIST = '11111111-2222-3333-4444-555555555555';
const ALBUM = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const NOCOVER = 'aaaaaaaa-bbbb-cccc-dddd-ffffffffffff';

const req = async (method, path, body) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json().catch(() => null) };
};

before(async () => {
  if (skip) return;
  process.env.DATABASE_URL = DB;
  delete process.env.ADMIN_PASSWORD_HASH;
  process.env.NODE_ENV = 'test';
  // Stand-in for MusicBrainz and the Cover Art Archive, answering in their JSON formats.
  mbServer = createServer((rq, rs) => {
    const url = new URL(rq.url, 'http://x');
    mbCalls.push({ path: url.pathname, agent: rq.headers['user-agent'], at: Date.now() });
    const json = (o) => { rs.setHeader('content-type', 'application/json'); rs.end(JSON.stringify(o)); };
    if (url.pathname === '/ws/2/artist') return json({ artists: [{ id: ARTIST, name: 'Apoc', type: 'Person', country: 'PH', area: { name: 'Philippines' }, 'life-span': { begin: '2010' }, disambiguation: 'Filipino rapper' }] });
    if (url.pathname === '/ws/2/release-group') {
      return json({ 'release-groups': [
        { id: ALBUM, title: 'Kings Road', 'primary-type': 'Album', 'secondary-types': [], 'first-release-date': '2019-05-01' },
        { id: NOCOVER, title: 'Street Tape', 'primary-type': 'Album', 'secondary-types': ['Mixtape/Street'], 'first-release-date': '2016' },
        { id: 'cccccccc-bbbb-cccc-dddd-eeeeeeeeeeee', title: 'Greatest Hits', 'primary-type': 'Album', 'secondary-types': ['Compilation'], 'first-release-date': '2022' },
      ] });
    }
    if (url.pathname === '/ws/2/release') {
      const group = url.searchParams.get('release-group');
      const credit = [{ name: 'Apoc', artist: { id: ARTIST, name: 'Apoc' }, joinphrase: '' }];
      return json({ releases: [
        { id: 'r2', title: 'Kings Road', status: 'Promotion', date: '2019-04-01', 'artist-credit': credit, 'release-group': { title: 'x' }, media: [] },
        {
          id: 'r1', title: group === ALBUM ? 'Kings Road' : 'Street Tape', status: 'Official', date: '2019-05-01', 'artist-credit': credit,
          'release-group': { id: group, title: group === ALBUM ? 'Kings Road' : 'Street Tape', 'primary-type': 'Album', 'secondary-types': group === ALBUM ? [] : ['Mixtape/Street'], 'first-release-date': group === ALBUM ? '2019-05-01' : '2016' },
          relations: group === ALBUM ? [{ type: 'free streaming', url: { resource: 'https://open.spotify.com/album/4kingsRoad' } }] : [],
          media: [{ position: 1, tracks: [
            { position: 1, title: 'Intro', 'artist-credit': credit },
            { position: 2, title: 'Truce', length: 215000, 'artist-credit': [{ name: 'Apoc', joinphrase: ' feat. ' }, { name: 'Shernan', joinphrase: '' }] },
          ] }],
        },
      ] });
    }
    if (url.pathname === `/release-group/${ALBUM}/front-500`) { rs.statusCode = 200; return rs.end(); }
    rs.statusCode = 404;
    return rs.end();
  }).listen(0);
  await new Promise((r) => mbServer.once('listening', r));
  const port = mbServer.address().port;
  process.env.MUSICBRAINZ_BASE = `http://127.0.0.1:${port}/ws/2`;
  process.env.COVERART_BASE = `http://127.0.0.1:${port}`;

  db = await import('../src/db.js');
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'));
  await db.query(`INSERT INTO leagues (name, slug) VALUES ('FlipTop', 'fliptop')`);
  await db.query(`INSERT INTO sources (league_id, channel_id, uploads_playlist_id) VALUES (1, 'UCa', 'UUa')`);
  const { tx, approveVideo } = await import('../server/services.js');
  for (const [yt, sides, date] of [['vid00000001', [['Apoc'], ['Shernan']], '2018-03-01'], ['vid00000002', [['Apoc'], ['Lhipkram']], '2020-01-01']]) {
    const { rows: [v] } = await db.query(
      `INSERT INTO videos (youtube_video_id, source_id, title, published_at, parse_status) VALUES ($1, 1, $2, $3, 'parsed') RETURNING id`,
      [yt, `${sides[0][0]} vs ${sides[1][0]}`, date]);
    await tx((c) => approveVideo(c, v.id, { sides }));
  }
  const { createApp } = await import('../server/app.js');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (skip) return;
  server.close();
  mbServer.close();
  await db.pool.end();
});

test('MusicBrainz: search, list releases, import tracklists with features and covers', { skip }, async () => {
  const artists = (await req('GET', '/api/admin/music/mb/artists?q=apoc')).body;
  assert.deepEqual(artists.map((a) => [a.name, a.area, a.since]), [['Apoc', 'Philippines', 2010]]);
  assert.match(mbCalls[0].agent, /^Battlerap\/1\.0 \(/, 'says who is asking, as MusicBrainz requires');

  const groups = (await req('GET', `/api/admin/music/mb/artists/${ARTIST}/groups`)).body;
  assert.deepEqual(groups.map((g) => [g.title, g.kind, g.year]), [['Kings Road', 'album', 2019], ['Street Tape', 'mixtape', 2016]], 'compilations are left out');
  // Requests are spaced out to MusicBrainz's one-a-second limit.
  assert.ok(mbCalls[1].at - mbCalls[0].at >= 1000);

  const imp = await req('POST', '/api/admin/music/mb/import', { group_id: ALBUM, artist: 'Apoc' });
  assert.equal(imp.status, 201, JSON.stringify(imp.body));
  assert.equal(imp.body.tracks, 2);
  assert.equal(imp.body.cover, true);
  assert.equal(imp.body.spotify, true, 'takes the Spotify album link MusicBrainz lists');
  const saved = (await req('GET', `/api/admin/music/releases/${imp.body.id}`)).body;
  assert.equal(saved.spotify_url, 'https://open.spotify.com/album/4kingsRoad');
  assert.deepEqual(saved.tracks.map((t) => t.length_ms), [null, 215000], 'keeps track lengths for YouTube matching');
  const rel = (await req('GET', `/api/public/releases/${imp.body.slug}`)).body;
  assert.equal(rel.year, 2019);
  assert.equal(rel.cover, `${process.env.COVERART_BASE}/release-group/${ALBUM}/front-500`);
  assert.deepEqual(rel.tracks.map((t) => [t.title, t.artists?.map((a) => a.link?.slug) ?? null]), [['Intro', null], ['Truce', ['apoc', 'shernan']]]);

  const tape = await req('POST', '/api/admin/music/mb/import', { group_id: NOCOVER });
  assert.equal(tape.body.cover, false, 'no cover when the archive has none');
  assert.equal(tape.body.spotify, false);
  assert.equal((await req('POST', '/api/admin/music/mb/import', { group_id: ALBUM })).status, 409, 'not imported twice');
  assert.ok((await req('GET', `/api/admin/music/mb/artists/${ARTIST}/groups`)).body.every((g) => g.imported));
  assert.equal((await req('POST', '/api/admin/music/mb/import', { group_id: 'not-an-id' })).status, 400);
});

test('collaborations: worked with, on record together, rivals on record', { skip }, async () => {
  const apoc = (await req('GET', '/api/public/emcees/apoc')).body;
  assert.deepEqual(apoc.music.worked_with.map((w) => [w.slug, w.tracks, w.battles, w.first_battle_year]), [['shernan', 2, 1, 2018]]);
  const h2h = (await req('GET', '/api/public/compare?a=apoc&b=shernan')).body;
  assert.deepEqual(h2h.on_record.map((t) => [t.title, t.year]), [['Truce', 2019], ['Truce', 2016]]); // both imported albums have it
  assert.deepEqual((await req('GET', '/api/public/compare?a=apoc&b=lhipkram')).body.on_record, []);
  const music = (await req('GET', '/api/public/music')).body;
  assert.deepEqual(music.rivals.map((r) => [r.a_slug, r.b_slug, r.battles, r.track_title]), [['apoc', 'shernan', 1, 'Truce']]);
});

test('fans can suggest a record or a crew, and accepting adds it', { skip }, async () => {
  const send = (body) => req('POST', '/api/public/submissions', { type: 'music', ...body });
  assert.equal((await send({ kind: 'release', name: 'X' })).status, 400, 'a record needs an artist');
  assert.equal((await send({ kind: 'release', name: 'X', artist: 'Y', link: 'https://example.com/x' })).status, 400);
  assert.equal((await send({ kind: 'release', name: 'New Tape', artist: 'Lhipkram', year: 2025, link: 'https://open.spotify.com/album/4aawyAB9vmqN3uQ7FjRGTy' })).status, 201);
  assert.equal((await send({ kind: 'crew', name: 'Fan Crew', members: 'Apoc\nShernan' })).status, 201);
  const inbox = (await req('GET', '/api/admin/submissions')).body;
  assert.equal(inbox.length, 2);
  const rel = inbox.find((s) => s.payload.kind === 'release');
  const ok = await req('POST', `/api/admin/submissions/${rel.id}/accept`, { name: 'New Tape (Deluxe)' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const page = (await req('GET', `/api/public/releases/${ok.body.applied.release}`)).body;
  assert.equal(page.title, 'New Tape (Deluxe)');
  assert.equal(page.spotify_url, 'https://open.spotify.com/album/4aawyAB9vmqN3uQ7FjRGTy');
  const crew = inbox.find((s) => s.payload.kind === 'crew');
  const ok2 = await req('POST', `/api/admin/submissions/${crew.id}/accept`, {});
  const crewPage = (await req('GET', `/api/public/crews/${ok2.body.applied.crew}`)).body;
  assert.deepEqual(crewPage.members.map((m) => m.emcee?.slug), ['apoc', 'shernan']);
});
