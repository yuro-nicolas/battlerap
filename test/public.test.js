// Public API test against a real Postgres. Runs only when TEST_DATABASE_URL is set;
// it drops and recreates every table in that database.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const DB = process.env.TEST_DATABASE_URL;
const skip = !DB && 'set TEST_DATABASE_URL to run';
let server, base, db;

const get = async (path) => {
  const res = await fetch(base + path);
  return { status: res.status, body: await res.json() };
};

before(async () => {
  if (skip) return;
  process.env.DATABASE_URL = DB;
  db = await import('../src/db.js');
  const { tx, bulkApproveVideos } = await import('../server/services.js');
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'));
  await db.query(`INSERT INTO leagues (name, slug) VALUES ('FlipTop', 'fliptop'), ('Motus Battle League', 'motus')`);
  await db.query(`INSERT INTO sources (league_id, channel_id, uploads_playlist_id) VALUES (1, 'UC1', 'UU1'), (2, 'UC2', 'UU2')`);
  const videos = [
    [1, 'FlipTop - Lhipkram vs Saint Ice', '2024-08-01', [['Lhipkram'], ['Saint Ice']]],
    [1, 'FlipTop - Lhipkram vs Saint Ice', '2025-03-11', [['Lhipkram'], ['Saint Ice']]],
    [1, 'FlipTop - Lhipkram vs Empithri', '2024-10-14', [['Lhipkram'], ['Empithri']]],
    [2, 'Motus Battle - LHIPKRAM vs KIDLAT', '2026-01-05', [['LHIPKRAM'], ['KIDLAT']]],
    [2, 'Motus - POSE & M STAR vs WAYAN & JUAN', '2026-02-01', [['POSE', 'M STAR'], ['WAYAN', 'JUAN']]],
  ];
  for (const [i, [src, title, date, sides]] of videos.entries()) {
    await db.query(
      `INSERT INTO videos (youtube_video_id, source_id, title, published_at, parse_status, parsed_json)
       VALUES ($1, $2, $3, $4, 'parsed', $5)`,
      [`yt${i}`, src, title, date, { format: '1v1', sides: sides.map((s) => s.map((name) => ({ name }))) }],
    );
  }
  const { rows } = await db.query('SELECT id FROM videos ORDER BY published_at');
  await tx((c) => bulkApproveVideos(c, rows.map((r) => r.id)));
  // Something that must never show publicly: an unapproved video and a hidden battle.
  await db.query(`INSERT INTO videos (youtube_video_id, source_id, title, parse_status) VALUES ('ytX', 1, 'Secret vs Hidden', 'needs_review')`);
  await db.query(`UPDATE battles SET status = 'hidden' WHERE title LIKE '%Empithri%'`);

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

test('home shows counts, latest battles and top emcees', { skip }, async () => {
  const { body } = await get('/api/public/home');
  assert.deepEqual(body.stats, { battles: 4, emcees: 7, leagues: 2 });
  assert.equal(body.latest[0].title, 'Motus - POSE & M STAR vs WAYAN & JUAN');
  assert.deepEqual(body.latest[0].sides[0].members.map((m) => m.name), ['M STAR', 'POSE']);
  assert.deepEqual({ ...body.topEmcees[0], cover: undefined }, { name: 'Lhipkram', slug: 'lhipkram', battles: 3, cover: undefined });
  assert.equal(body.topEmcees[0].cover.youtube_video_id, 'yt3');
  assert.deepEqual(body.leagueRows.map((r) => [r.slug, r.items.length]), [['fliptop', 2], ['motus', 2]]);
});

test('battle list filters by league, year and name, and hides hidden battles', { skip }, async () => {
  assert.equal((await get('/api/public/battles')).body.total, 4);
  assert.equal((await get('/api/public/battles?league=motus')).body.total, 2);
  assert.equal((await get('/api/public/battles?year=2024')).body.total, 1);
  assert.equal((await get('/api/public/battles?q=empithri')).body.total, 0); // hidden
  assert.equal((await get('/api/public/battles?q=lhipkram')).body.total, 3);
});

test('battle page lists rematches between the same two emcees', { skip }, async () => {
  const list = (await get('/api/public/battles?q=saint')).body.items;
  const { body } = await get(`/api/public/battles/${list[0].id}`);
  assert.equal(body.youtube_video_id, 'yt1');
  assert.equal(body.rematches.length, 1);
  assert.equal(body.rematches[0].id, list[1].id);
  const hidden = await db.query(`SELECT id FROM battles WHERE status = 'hidden'`);
  assert.equal((await get(`/api/public/battles/${hidden.rows[0].id}`)).status, 404);
});

test('emcee page has history, leagues, aliases and frequent opponents', { skip }, async () => {
  const { body } = await get('/api/public/emcees/lhipkram');
  assert.equal(body.name, 'Lhipkram');
  assert.equal(body.stats.battles, 3);
  assert.deepEqual(body.stats.leagues.map((l) => l.slug), ['fliptop', 'motus']);
  assert.equal(body.stats.record, null); // no sourced results yet
  assert.deepEqual(body.opponents, [{ name: 'Saint Ice', slug: 'saint-ice', times: 2 }]);
  assert.equal(body.battles[0].my_side, 1);
  assert.equal((await get('/api/public/emcees/nobody')).status, 404);
});

test('search finds emcees and battles but never unapproved videos', { skip }, async () => {
  const { body } = await get('/api/public/search?q=lhip');
  assert.equal(body.emcees[0].slug, 'lhipkram');
  assert.equal(body.battles.length, 3);
  const secret = await get('/api/public/search?q=secret');
  assert.deepEqual(secret.body, { emcees: [], battles: [] });
});

test('leagues list and league page', { skip }, async () => {
  const leagues = (await get('/api/public/leagues')).body;
  assert.deepEqual(leagues.map((l) => [l.slug, l.battles]), [['fliptop', 2], ['motus', 2]]);
  const motus = (await get('/api/public/leagues/motus')).body;
  assert.equal(motus.emcees, 6);
  assert.equal(motus.topEmcees, undefined); // replaced by champions
});

test('league page has description, people and champions linked to profiles', { skip }, async () => {
  await db.query(`UPDATE leagues SET description = 'First league.\n\nSecond paragraph.', tournament_name = 'Isabuhay', founded_year = 2010 WHERE slug = 'fliptop'`);
  await db.query(`INSERT INTO league_people (league_id, name, role, position) VALUES (1, 'Anygma', 'Founder and CEO', 0), (1, 'Kuya Kevin', NULL, 1)`);
  await db.query(`INSERT INTO league_champions (league_id, year, champion_name, runner_up_name)
                  VALUES (1, 2024, 'GL', 'Vitrum'), (1, 2025, 'Katana', 'Lhipkram'), (1, 2020, 'M Zhayt', 'LHIPKRAM'), (1, 2019, 'Saint Ice', NULL)`);
  const { body } = await get('/api/public/leagues/fliptop');
  assert.equal(body.tournament_name, 'Isabuhay');
  assert.equal(body.founded_year, 2010);
  assert.deepEqual(body.people.map((p) => [p.name, p.role]), [['Anygma', 'Founder and CEO'], ['Kuya Kevin', null]]);
  assert.deepEqual(body.champions.map((c) => c.year), [2025, 2024, 2020, 2019]); // newest first
  assert.equal(body.champions[3].cover.youtube_video_id, 'yt1'); // picture from Saint Ice's latest battle
  assert.equal(body.champions[0].cover, null); // no profile, no picture
  assert.equal(body.champions[0].runner_up_slug, 'lhipkram'); // linked: Lhipkram has a profile
  assert.equal(body.champions[2].runner_up_slug, 'lhipkram'); // any spelling links
  assert.equal(body.champions[0].champion_slug, null); // Katana has no profile here yet
  assert.equal(body.cover.youtube_video_id, 'yt1');
});
