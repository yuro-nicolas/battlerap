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
  assert.deepEqual({ ...body.topEmcees[0], cover: undefined }, { name: 'Lhipkram', slug: 'lhipkram', battles: 3, cover: undefined, photo_url: null });
  assert.equal(body.topEmcees[0].cover.youtube_video_id, 'yt3');
  assert.deepEqual(body.leagueRows.map((r) => [r.slug, r.items.length]), [['fliptop', 2], ['motus', 2]]);
});

test('battle list filters by league, year and name, and hides hidden battles', { skip }, async () => {
  assert.equal((await get('/api/public/battles')).body.total, 4);
  assert.equal((await get('/api/public/battles?league=motus')).body.total, 2);
  assert.equal((await get('/api/public/battles?year=2024')).body.total, 1);
  // Several leagues and years at once.
  assert.equal((await get('/api/public/battles?league=fliptop,motus')).body.total, 4);
  assert.equal((await get('/api/public/battles?league=fliptop&league=motus')).body.total, 4);
  assert.equal((await get('/api/public/battles?year=2024,2026')).body.total, 3);
  assert.equal((await get('/api/public/battles?league=fliptop&year=2025,2026')).body.total, 1);
  assert.equal((await get('/api/public/battles?year=2024,nope')).body.total, 1, 'ignores junk years');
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
  assert.deepEqual(secret.body, { emcees: [], battles: [], fuzzy: false });
});

test('search forgives typos and says so', { skip }, async () => {
  const { body } = await get('/api/public/search?q=lhipkrm');
  assert.equal(body.fuzzy, true);
  assert.equal(body.emcees[0].slug, 'lhipkram');
  assert.ok(body.battles.length > 0, 'shows the closest emcee\'s battles');
  const exact = (await get('/api/public/search?q=Lhipkram')).body;
  assert.equal(exact.fuzzy, false);
  assert.equal((await get('/api/public/search?q=100%25')).status, 200); // % and _ are not wildcards
});

test('head to head compares two emcees', { skip }, async () => {
  const { rows } = await db.query(
    `SELECT a.slug AS a, b.slug AS b FROM battle_participants pa JOIN battle_participants pb ON pb.battle_id = pa.battle_id AND pb.side <> pa.side
     JOIN emcees a ON a.id = pa.emcee_id JOIN emcees b ON b.id = pb.emcee_id LIMIT 1`);
  const { status, body } = await get(`/api/public/compare?a=${rows[0].a}&b=${rows[0].b}`);
  assert.equal(status, 200);
  assert.ok(body.meetings.length >= 1);
  assert.ok(body.a.stats.battles >= 1 && body.b.stats.battles >= 1);
  assert.equal(body.a.battles, undefined, 'full battle lists stay on the server');
  assert.equal((await get(`/api/public/compare?a=${rows[0].a}&b=${rows[0].a}`)).status, 400);
  assert.equal((await get(`/api/public/compare?a=${rows[0].a}&b=nobody`)).status, 404);
});

test('trending ranks battles by views gained this week', { skip }, async () => {
  const { rows: vids } = await db.query(`SELECT v.id FROM videos v JOIN battles b ON b.video_id = v.id WHERE b.status = 'published' ORDER BY v.id LIMIT 2`);
  await db.query(`INSERT INTO video_view_history (video_id, day, view_count) VALUES
    ($1, current_date - 7, 1000), ($1, current_date, 1700), ($2, current_date - 7, 1000), ($2, current_date, 71000)
    ON CONFLICT (video_id, day) DO UPDATE SET view_count = EXCLUDED.view_count`, [vids[0].id, vids[1].id]);
  const home = (await get('/api/public/home')).body;
  const ids = home.trending.map((b) => b.id);
  const { rows: bs } = await db.query('SELECT id, video_id FROM battles WHERE video_id = ANY($1)', [[vids[0].id, vids[1].id]]);
  const fast = bs.find((b) => b.video_id === vids[1].id).id;
  const slow = bs.find((b) => b.video_id === vids[0].id).id;
  assert.ok(ids.indexOf(fast) < ids.indexOf(slow), 'the faster-growing battle ranks higher');
  assert.equal(home.trending.find((b) => b.id === fast).views_per_day, 10000);
});

test('leagues list and league page', { skip }, async () => {
  const leagues = (await get('/api/public/leagues')).body;
  assert.deepEqual(leagues.map((l) => [l.slug, l.battles]), [['fliptop', 2], ['motus', 2]]);
  const motus = (await get('/api/public/leagues/motus')).body;
  assert.equal(motus.emcees, 6);
  assert.equal(motus.topEmcees, undefined); // replaced by champions
});

test('league page groups champions by tournament and links team members', { skip }, async () => {
  await db.query(`UPDATE leagues SET description = 'First league.', founded_year = 2010 WHERE slug = 'fliptop'`);
  await db.query(`INSERT INTO league_champions (league_id, series, event, year, champion_name, position) VALUES
    (1, 'Isabuhay', NULL, 2025, 'Katana', 0),
    (1, 'Isabuhay', NULL, 2019, 'Saint Ice', 1),
    (1, 'Isabuhay', NULL, 2018, 'saint ice', 2),
    (1, 'Dos por Dos', NULL, 2024, 'Lhipkram & Empithri', 3),
    (1, 'Isabuhay', NULL, 2020, 'Lhipkram', 4),
    (2, 'Pedestal', 'Pedestal 1', 2022, 'Class G', 0),
    (2, 'Pedestal', 'Pedestal 2', 2023, 'KIDLAT', 1)`);
  const { body } = await get('/api/public/leagues/fliptop');
  assert.equal(body.founded_year, 2010);
  assert.equal(body.people, undefined);
  assert.deepEqual(body.champions.map((g) => g.series), ['Isabuhay', 'Dos por Dos']); // editor order
  const isa = body.champions[0].items;
  assert.deepEqual(isa.map((c) => c.year), [2025, 2020, 2019, 2018]); // newest first
  assert.equal(isa[0].members[0].slug, null); // Katana has no profile here
  assert.equal(isa[0].cover, null);
  assert.equal(isa[2].members[0].slug, 'saint-ice');
  assert.equal(isa[2].cover.youtube_video_id, 'yt1');
  const team = body.champions[1].items[0];
  assert.deepEqual(team.members, [{ name: 'Lhipkram', slug: 'lhipkram' }, { name: 'Empithri', slug: null }]); // Empithri's battle is hidden
  assert.ok(team.cover); // picture from Lhipkram

  const motus = (await get('/api/public/leagues/motus')).body;
  assert.deepEqual(motus.champions[0].items.map((c) => [c.event, c.members[0].slug]), [['Pedestal 2', 'kidlat'], ['Pedestal 1', null]]);
});

test('tournament page: bracket with auto-linked videos, champion profile, and links from the league page', { skip }, async () => {
  // A 4-slot Isabuhay 2025: Lhipkram beats Empithri (hidden battle, no video) and Kidlat; final vs Saint Ice.
  const { rows } = await db.query(
    `INSERT INTO tournaments (league_id, name, series, year, size, status, slug)
     VALUES (1, 'Isabuhay', 'Isabuhay', 2025, 4, 'finished', 'isabuhay-2025') RETURNING id`,
  );
  const tid = rows[0].id;
  await db.query(
    `INSERT INTO tournament_matches (tournament_id, round, position, side_a, side_b, winner) VALUES
     ($1, 2, 0, 'Lhipkram', 'Empithri', 1),
     ($1, 2, 1, 'Saint Ice', 'Nobody', 1),
     ($1, 1, 0, 'Lhipkram', 'SAINT ICE', 1)`,
    [tid],
  );
  await db.query(`INSERT INTO league_champions (league_id, series, year, champion_name, position) VALUES (1, 'Isabuhay', 2025, 'Lhipkram', 9)
                  ON CONFLICT DO NOTHING`);

  const { body } = await get('/api/public/tournaments/isabuhay-2025');
  assert.equal(body.league_slug, 'fliptop');
  assert.deepEqual(body.rounds.map((r) => r.label), ['Semifinals', 'Final']); // first round first
  const final = body.rounds[1].matches[0];
  assert.equal(final.battle.youtube_video_id, 'yt1'); // the 2025 Lhipkram vs Saint Ice battle, not the 2024 one
  assert.equal(final.sides[0].winner, true);
  assert.equal(body.rounds[0].matches[0].battle, null); // Empithri's battle is hidden
  assert.equal(body.champion.members[0].slug, 'lhipkram');
  assert.deepEqual(body.champion.runner_up, [{ name: 'SAINT ICE', slug: 'saint-ice' }]);
  assert.equal(body.champion.league_battles, 2); // Lhipkram's visible FlipTop battles

  const league = (await get('/api/public/leagues/fliptop')).body;
  const t = league.tournaments.find((x) => x.slug === 'isabuhay-2025');
  assert.equal(t.champion, 'Lhipkram'); // from the bracket's final
  const card = league.champions.find((g) => g.series === 'Isabuhay').items.find((c) => c.year === 2025);
  assert.equal(card.tournament_slug, 'isabuhay-2025');
  assert.equal((await get('/api/public/tournaments/nope')).status, 404);
});

test('emcees and league years filter by several leagues', { skip }, async () => {
  const by = async (q) => Object.fromEntries((await get(`/api/public/emcees?${q}`)).body.items.map((e) => [e.slug, e.battles]));
  const motus = await by('league=motus');
  assert.equal(motus.lhipkram, 1, 'counts only battles in the picked league');
  assert.equal(motus['saint-ice'], undefined);
  const both = await by('league=fliptop,motus');
  assert.equal(both.lhipkram, 3);
  assert.equal(both.kidlat, 1);
  assert.equal((await get('/api/public/emcees?league=fliptop')).body.items.some((e) => e.slug === 'kidlat'), false);
  assert.deepEqual((await get('/api/public/leagues/fliptop/years')).body, [2025, 2024]);
  assert.deepEqual((await get('/api/public/leagues/motus/years')).body, [2026]);
});

test('emcees can be sorted by total views', { skip }, async () => {
  await db.query(`UPDATE videos SET view_count = CASE youtube_video_id WHEN 'yt0' THEN 100 WHEN 'yt1' THEN 200 WHEN 'yt3' THEN 5000 WHEN 'yt4' THEN 900000 ELSE view_count END`);
  const byViews = (await get('/api/public/emcees?sort=views')).body.items;
  // POSE & M STAR & WAYAN & JUAN share the 900,000-view battle; KIDLAT and Lhipkram share 5,000.
  assert.deepEqual(byViews.slice(0, 4).map((e) => e.views), [900000, 900000, 900000, 900000]);
  const lhip = byViews.find((e) => e.slug === 'lhipkram');
  assert.equal(lhip.views, 5300); // 100 + 200 + 5000
  const kidlatIndex = byViews.findIndex((e) => e.slug === 'kidlat');
  assert.ok(byViews.findIndex((e) => e.slug === 'lhipkram') < kidlatIndex); // more views first
  const byBattles = (await get('/api/public/emcees')).body.items;
  assert.equal(byBattles[0].slug, 'lhipkram'); // default sort unchanged
  const profile = (await get('/api/public/emcees/lhipkram')).body;
  assert.equal(profile.stats.views, 5300);
});

test('emcee sorts can be reversed with dir=asc|desc', { skip }, async () => {
  const views = async (q) => (await get(`/api/public/emcees?${q}`)).body.items.map((e) => e.views);
  const desc = await views('sort=views');
  const asc = await views('sort=views&dir=asc');
  assert.deepEqual(desc, [...desc].sort((a, b) => b - a));
  assert.deepEqual(asc, [...asc].sort((a, b) => a - b));
  const names = async (q) => (await get(`/api/public/emcees?${q}`)).body.items.map((e) => e.name.toLowerCase());
  const az = await names('sort=name');
  assert.deepEqual(az, [...az].sort());
  assert.deepEqual(await names('sort=name&dir=desc'), [...az].reverse());
  const fewest = (await get('/api/public/emcees?sort=battles&dir=asc')).body.items;
  assert.equal(fewest[0].battles, 1);
});

test('link previews: each page gets its own title, description and picture', { skip }, async () => {
  const { metaFor, renderHtml } = await import('../server/meta.js');
  const origin = 'https://battlerap.example';
  const battleId = (await get('/api/public/battles?q=saint')).body.items[0].id;

  const battle = await metaFor(`/battles/${battleId}`, origin);
  assert.equal(battle.title, 'Lhipkram vs Saint Ice');
  assert.match(battle.description, /^FlipTop, Mar 11, 2025\./);
  assert.equal(battle.image, 'https://i.ytimg.com/vi/yt1/hqdefault.jpg');

  const emcee = await metaFor('/emcees/lhipkram', origin);
  assert.equal(emcee.title, 'Lhipkram');
  assert.match(emcee.description, /^3 battles in FlipTop and Motus Battle League, 2024 to 2026\./);

  const league = await metaFor('/leagues/fliptop', origin);
  assert.equal(league.title, 'FlipTop');

  const missing = await metaFor('/emcees/nobody-at-all', origin);
  assert.equal(missing.title, 'Page not found');
  assert.equal(missing.notFound, true);

  const template = '<html><head><meta name="description" content="x" /><title>Battlerap</title></head><body></body></html>';
  const html = renderHtml(template, { ...battle, title: 'A "quoted" <name>' }, `${origin}/battles/${battleId}`);
  assert.match(html, /<title>A &quot;quoted&quot; &lt;name&gt; \| Battlerap<\/title>/);
  assert.match(html, /<meta property="og:image" content="https:\/\/i\.ytimg\.com\/vi\/yt1\/hqdefault\.jpg" \/>/);
  assert.match(html, /<meta property="og:url" content="https:\/\/battlerap\.example\/battles\/\d+" \/>/);
  assert.doesNotMatch(html, /<name>/); // escaped
  const home = renderHtml(template, await metaFor('/', origin), `${origin}/`);
  assert.match(home, /og:image" content="https:\/\/battlerap\.example\/og\.png"/); // site share image
  assert.match(home, /og:image:width" content="1200"/);
});
