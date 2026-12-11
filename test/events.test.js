// Events, their cards, the map, and event submissions.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const DB = process.env.TEST_DATABASE_URL;
const skip = !DB && 'set TEST_DATABASE_URL to run';
let server, base, db;

const req = async (method, path, body) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const iso = (days) => new Date(Date.now() + days * 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });

before(async () => {
  if (skip) return;
  process.env.DATABASE_URL = DB;
  delete process.env.ADMIN_PASSWORD_HASH;
  process.env.NODE_ENV = 'test';
  db = await import('../src/db.js');
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'));
  await db.query(`INSERT INTO leagues (name, slug) VALUES ('FlipTop', 'fliptop'), ('Motus', 'motus')`);
  await db.query(`INSERT INTO sources (league_id, channel_id, uploads_playlist_id) VALUES (1, 'UCa', 'UUa'), (2, 'UCb', 'UUb')`);
  const { tx, approveVideo } = await import('../server/services.js');
  // A FlipTop battle uploaded 20 days ago, a Motus battle between the same two, and one more.
  const add = async (yt, src, title, days, sides) => {
    const { rows: [v] } = await db.query(
      `INSERT INTO videos (youtube_video_id, source_id, title, published_at, parse_status) VALUES ($1, $2, $3, $4, 'parsed') RETURNING id`,
      [yt, src, title, iso(days)]);
    await tx((c) => approveVideo(c, v.id, { sides }));
  };
  await add('vid00000001', 1, 'FlipTop - Apoc vs Shernan', -20, [['Apoc'], ['Shernan']]);
  await add('vid00000002', 2, 'Motus - Apoc vs Shernan', -19, [['Apoc'], ['Shernan']]);
  await add('vid00000003', 1, 'FlipTop - Lhipkram & Empithri vs Juan & Pedro', -18, [['Lhipkram', 'Empithri'], ['Juan', 'Pedro']]);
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

test('cities are found on the map, with or without "City"', { skip }, async () => {
  const { findPlace } = await import('../src/places.js');
  assert.equal(findPlace('Quezon City').province, 'Metro Manila');
  assert.equal(findPlace('cebu').name, 'Cebu City');
  assert.equal(findPlace('Makati, Metro Manila').name, 'Makati');
  assert.equal(findPlace('Atlantis'), null);
});

test('the admin adds events and checks what it gets', { skip }, async () => {
  assert.equal((await req('POST', '/api/admin/events', { name: '' , date: iso(5) })).status, 400);
  assert.equal((await req('POST', '/api/admin/events', { name: 'X', date: 'soon' })).status, 400);
  assert.equal((await req('POST', '/api/admin/events', { name: 'X', date: iso(5), card: 'just one name' })).status, 400);
  assert.equal((await req('POST', '/api/admin/events', { name: 'X', date: iso(5), lat: 51.5, lng: -0.1 })).status, 400, 'outside the Philippines');

  const past = await req('POST', '/api/admin/events', {
    name: 'Ahon 99', date: iso(-21), league_id: 1, venue: 'Metrotent', city: 'Pasig',
    card: 'apoc vs SHERNAN\nLhipkram & Empithri vs Juan & Pedro\nNobody vs Someone',
  });
  assert.equal(past.status, 201, JSON.stringify(past.body));
  assert.equal(past.body.slug, 'ahon-99');
  const again = await req('POST', '/api/admin/events', { name: 'Ahon 99', date: iso(-21) });
  assert.notEqual(again.body.slug, 'ahon-99', 'slugs stay unique');

  const soon = await req('POST', '/api/admin/events', { name: 'Motus Night', date: iso(10), league_id: 2, city: 'Davao City', card: 'Apoc vs Shernan' });
  assert.equal(soon.status, 201);
  const { rows: [pin] } = await db.query('SELECT lat, lng FROM events WHERE id = $1', [soon.body.id]);
  assert.ok(Math.abs(pin.lat - 7.19) < 0.01, 'coordinates come from the city');
});

test('the event page links uploaded battles from its card', { skip }, async () => {
  const { status, body } = await req('GET', '/api/public/events/ahon-99');
  assert.equal(status, 200);
  assert.equal(body.upcoming, false);
  const [first, team, unknown] = body.card;
  assert.ok(first.battle, 'matched despite different capitalisation');
  const { rows: [fliptop] } = await db.query(`SELECT b.id FROM battles b JOIN videos v ON v.id = b.video_id WHERE v.youtube_video_id = 'vid00000001'`);
  assert.equal(first.battle.id, fliptop.id, 'the battle from the event’s own league, not Motus');
  assert.deepEqual(first.sides.map((s) => s[0].slug), ['apoc', 'shernan']);
  assert.ok(team.battle, 'tag-team matchups match too');
  assert.equal(unknown.battle, null);
  assert.equal(unknown.sides[0][0].slug, null);
  assert.equal((await req('GET', '/api/public/events/nope')).status, 404);
});

test('upcoming and past events, the home rail, and the map', { skip }, async () => {
  const list = (await req('GET', '/api/public/events')).body;
  assert.deepEqual(list.upcoming.map((e) => e.name), ['Motus Night']);
  assert.ok(list.past.some((e) => e.name === 'Ahon 99'));
  assert.equal(list.past.find((e) => e.slug === 'ahon-99').headline[0], 'apoc vs SHERNAN');
  assert.deepEqual((await req('GET', '/api/public/events?league=motus')).body.upcoming.map((e) => e.name), ['Motus Night']);
  const both = (await req('GET', `/api/public/events?league=nope,motus`)).body;
  assert.deepEqual(both.upcoming.map((e) => e.name), ['Motus Night'], 'several leagues at once');
  assert.equal((await req('GET', '/api/public/events?league=nope')).body.upcoming.length, 0);

  const home = (await req('GET', '/api/public/home')).body;
  assert.deepEqual(home.events.map((e) => e.name), ['Motus Night']);

  // A league with a home city joins the map.
  const save = await req('PUT', '/api/admin/leagues/1', { description: '', champions: [], city: 'Quezon City' });
  assert.equal(save.status, 200, JSON.stringify(save.body));
  assert.equal((await req('PUT', '/api/admin/leagues/1', { champions: [], city: 'Atlantis' })).status, 400);
  // A town that isn't on the list works once its coordinates are typed in.
  const typed = await req('PUT', '/api/admin/leagues/2', { champions: [], city: 'Tanauan', region: 'Batangas', lat: '14.086', lng: '121.150' });
  assert.equal(typed.status, 200, JSON.stringify(typed.body));
  assert.equal((await req('PUT', '/api/admin/leagues/2', { champions: [], city: 'Tanauan', lat: '51.5', lng: '-0.12' })).status, 400);
  const leagues = (await req('GET', '/api/public/leagues')).body;
  assert.deepEqual(leagues.map((l) => [l.slug, l.city, l.region]).sort(), [['fliptop', 'Quezon City', 'Metro Manila'], ['motus', 'Tanauan', 'Batangas']]);
  // Picking "Town, Province" from the suggestions.
  assert.equal((await req('PUT', '/api/admin/leagues/2', { champions: [], city: 'Mabalacat, Pampanga' })).status, 200);
  assert.equal((await req('GET', '/api/public/leagues')).body.find((l) => l.slug === 'motus').city, 'Mabalacat');
  const map = (await req('GET', '/api/public/map')).body;
  await req('PUT', '/api/admin/leagues/2', { champions: [], city: '' });
  const map2 = (await req('GET', '/api/public/map')).body;
  const qc = map2.find((p) => p.name === 'Quezon City');
  assert.deepEqual(qc.leagues.map((l) => l.slug), ['fliptop']);
  const davao = map.find((p) => p.upcoming.length);
  assert.equal(davao.upcoming[0].name, 'Motus Night');
  assert.equal(map[0], davao, 'places with upcoming events come first');
});

test('fans can send events, and accepting one adds it', { skip }, async () => {
  assert.equal((await req('POST', '/api/public/submissions', { type: 'event', name: 'Fan Fest', date: 'later' })).status, 400);
  const sent = await req('POST', '/api/public/submissions', { type: 'event', name: 'Fan Fest', date: iso(30), city: 'Cebu City', league: 'motus', card: 'Apoc vs Shernan' });
  assert.equal(sent.status, 201);
  const [sub] = (await req('GET', '/api/admin/submissions')).body;
  assert.equal(sub.type, 'event');
  const ok = await req('POST', `/api/admin/submissions/${sub.id}/accept`, { venue: 'IEC Pavilion' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const page = (await req('GET', `/api/public/events/${ok.body.applied.slug}`)).body;
  assert.equal(page.venue, 'IEC Pavilion');
  assert.equal(page.league, 'Motus');
});

test('deleting an event', { skip }, async () => {
  const { rows: [e] } = await db.query(`SELECT id FROM events WHERE name = 'Fan Fest'`);
  assert.equal((await req('DELETE', `/api/admin/events/${e.id}`)).status, 200);
  assert.equal((await req('DELETE', `/api/admin/events/${e.id}`)).status, 404);
});
