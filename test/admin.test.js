// Admin API test against a real Postgres. Runs only when TEST_DATABASE_URL is set;
// it drops and recreates every table in that database.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import bcrypt from 'bcryptjs';

const DB = process.env.TEST_DATABASE_URL;
const skip = !DB && 'set TEST_DATABASE_URL to run';

let server, base, db, cookie = '';

async function api(method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  return { status: res.status, body: await res.json() };
}

async function addVideo(ytId, title, sides) {
  const parsed = sides ? { format: '1v1', sides: sides.map((s) => s.map((name) => ({ name, emceeId: null }))), unknown: sides.flat() } : null;
  const { rows } = await db.query(
    `INSERT INTO videos (youtube_video_id, source_id, title, published_at, parse_status, parsed_json)
     VALUES ($1, 1, $2, '2026-05-01', $3, $4) RETURNING id`,
    [ytId, title, sides ? 'parsed' : 'needs_review', parsed],
  );
  return rows[0].id;
}

before(async () => {
  if (skip) return;
  process.env.DATABASE_URL = DB;
  process.env.ADMIN_USERNAME = 'yuro';
  process.env.ADMIN_PASSWORD_HASH = await bcrypt.hash('correct horse battery', 4);
  process.env.JWT_SECRET = 'test-secret';
  db = await import('../src/db.js');
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'));
  await db.query(`INSERT INTO leagues (name, slug) VALUES ('FlipTop', 'fliptop')`);
  await db.query(`INSERT INTO sources (league_id, channel_id, uploads_playlist_id) VALUES (1, 'UCx', 'UUx')`);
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

test('admin routes need a login', { skip }, async () => {
  assert.equal((await api('GET', '/api/admin/videos')).status, 401);
  assert.equal((await api('POST', '/api/auth/login', { username: 'yuro', password: 'wrong' })).status, 401);
  const ok = await api('POST', '/api/auth/login', { username: 'yuro', password: 'correct horse battery' });
  assert.equal(ok.status, 200);
  assert.equal((await api('GET', '/api/auth/me')).body.username, 'yuro');
});

test('approving a video creates the battle and emcee profiles', { skip }, async () => {
  const vid = await addVideo('v1', 'FlipTop - Lhipkram vs Sur Henyo', [['Lhipkram'], ['Sur Henyo']]);
  const res = await api('POST', `/api/admin/videos/${vid}/approve`);
  assert.equal(res.status, 200);
  const { rows } = await db.query(`SELECT e.display_name, e.slug, bp.side FROM battle_participants bp JOIN emcees e ON e.id = bp.emcee_id ORDER BY side`);
  assert.deepEqual(rows, [
    { display_name: 'Lhipkram', slug: 'lhipkram', side: 1 },
    { display_name: 'Sur Henyo', slug: 'sur-henyo', side: 2 },
  ]);
  assert.equal((await api('POST', `/api/admin/videos/${vid}/approve`)).status, 409);
});

test('a second battle reuses an emcee even with different spelling', { skip }, async () => {
  const vid = await addVideo('v2', 'Motus Battle - SURHENYO vs NEWBIE', [['SURHENYO'], ['NEWBIE']]);
  await api('POST', `/api/admin/videos/${vid}/approve`);
  const { rows } = await db.query(`SELECT count(*)::int AS n FROM emcees`);
  assert.equal(rows[0].n, 3); // Lhipkram, Sur Henyo, NEWBIE
});

test('a needs-review video can be approved with typed names', { skip }, async () => {
  const vid = await addVideo('v3', 'Motus Battle - PISTOLERO | JERICHO vs DODONG SAYPA | BOSS BARS');
  assert.equal((await api('POST', `/api/admin/videos/${vid}/approve`)).status, 400);
  const res = await api('POST', `/api/admin/videos/${vid}/approve`, { sides: [['Pistolero', 'Jericho'], ['Dodong Saypa', 'Boss Bars']] });
  assert.equal(res.status, 200);
  const { rows } = await db.query(`SELECT format FROM battles WHERE id = $1`, [res.body.battleId]);
  assert.equal(rows[0].format, '2v2');
});

test('bulk approve handles good and bad videos separately', { skip }, async () => {
  const a = await addVideo('v4', 'A vs B', [['Alpha'], ['Bravo']]);
  const b = await addVideo('v5', 'C vs C', [['Charlie'], ['charlie']]); // same emcee twice
  const res = await api('POST', '/api/admin/videos/bulk-approve', { ids: [a, b] });
  assert.equal(res.body.approved, 1);
  assert.equal(res.body.failed.length, 1);
  assert.match(res.body.failed[0].error, /twice/);
});

test('undo removes the battle and emcees left with no battles', { skip }, async () => {
  const { rows } = await db.query(`SELECT id FROM videos WHERE youtube_video_id = 'v4'`);
  const res = await api('POST', `/api/admin/videos/${rows[0].id}/unapprove`);
  assert.deepEqual(res.body.removedEmcees.map((e) => e.display_name).sort(), ['Alpha', 'Bravo']);
  const status = await db.query(`SELECT parse_status FROM videos WHERE id = $1`, [rows[0].id]);
  assert.equal(status.rows[0].parse_status, 'parsed');
});

test('rename keeps the old spelling as an alias; merge moves battles', { skip }, async () => {
  const list = (await api('GET', '/api/admin/emcees?q=newbie')).body;
  const newbie = list[0];
  assert.equal((await api('PATCH', `/api/admin/emcees/${newbie.id}`, { display_name: 'Newbie' })).status, 200);
  const sur = (await api('GET', '/api/admin/emcees?q=sur')).body[0];
  assert.equal((await api('PATCH', `/api/admin/emcees/${newbie.id}`, { display_name: 'Sur Henyo' })).status, 409);

  // Newbie battled Sur Henyo, so they can't be the same person.
  assert.equal((await api('POST', '/api/admin/emcees/merge', { keepId: sur.id, mergeId: newbie.id })).status, 409);

  // A real duplicate: "Lhipkram Jr" is a typo profile of Lhipkram.
  const vid = await addVideo('v6', 'Lhipkram Jr vs Delta', [['Lhipkram Jr'], ['Delta']]);
  await api('POST', `/api/admin/videos/${vid}/approve`);
  const lhip = (await api('GET', '/api/admin/emcees?q=lhipkram')).body;
  const keep = lhip.find((e) => e.display_name === 'Lhipkram');
  const dupe = lhip.find((e) => e.display_name === 'Lhipkram Jr');
  const merged = await api('POST', '/api/admin/emcees/merge', { keepId: keep.id, mergeId: dupe.id });
  assert.equal(merged.body.battlesMoved, 1);
  const after = (await api('GET', '/api/admin/emcees?q=jr')).body;
  assert.equal(after.length, 1); // found through the kept alias
  assert.equal(after[0].display_name, 'Lhipkram');
  assert.equal(after[0].battles, 2);
});

test('queue lists and counts by status, and every change is logged', { skip }, async () => {
  const counts = (await api('GET', '/api/admin/videos/counts')).body;
  assert.equal(counts.approved, 4);
  assert.equal(counts.parsed, 2);
  const list = (await api('GET', '/api/admin/videos?status=approved')).body;
  assert.equal(list.total, 4);
  assert.ok(list.items[0].battle_id);
  // "new" tags are live: Alpha (from the undone battle) is unknown again, Delta is known.
  const parsed = (await api('GET', '/api/admin/videos?status=parsed')).body.items;
  assert.deepEqual(parsed.find((v) => v.title === 'A vs B').unknown, ['Alpha', 'Bravo']);
  await addVideo('v7', 'Delta vs Echo', [['Delta'], ['Echo']]);
  const fresh = (await api('GET', '/api/admin/videos?status=parsed')).body.items.find((v) => v.title === 'Delta vs Echo');
  assert.deepEqual(fresh.unknown, ['Echo']);
  const knownOnly = (await api('GET', '/api/admin/videos?status=parsed&unknown=none')).body;
  assert.equal(knownOnly.total, 0);
  const audit = (await api('GET', '/api/admin/audit')).body;
  assert.ok(audit.some((a) => a.action === 'merge'));
  assert.ok(audit.some((a) => a.action === 'unapprove'));
});

test('approve all respects the filters and creates each emcee once', { skip }, async () => {
  await addVideo('v8', 'Foxtrot vs Golf', [['Foxtrot'], ['Golf']]);
  await addVideo('v9', 'FOXTROT vs Hotel', [['FOXTROT'], ['Hotel']]); // same emcee, different case
  await addVideo('v10', 'Golf vs Golf', [['Golf'], ['golf']]); // can't be approved as read

  // With "no new names", nothing qualifies yet: every parsed row has a new name.
  const none = await api('POST', '/api/admin/videos/approve-all', { unknown: 'none' });
  assert.equal(none.status, 400);

  const res = await api('POST', '/api/admin/videos/approve-all', {});
  assert.equal(res.status, 200);
  const before = 4; // approved by the earlier tests
  const counts = (await api('GET', '/api/admin/videos/counts')).body;
  assert.equal(counts.approved, before + res.body.approved);
  assert.ok(res.body.failed.some((f) => /twice/.test(f.error)));
  assert.equal(counts.parsed, res.body.failed.length);

  const fox = (await api('GET', '/api/admin/emcees?q=foxtrot')).body;
  assert.equal(fox.length, 1);
  assert.equal(fox[0].display_name, 'Foxtrot'); // older video's spelling wins
  assert.equal(fox[0].battles, 2);

  // A bulk-approved battle can be undone like any other.
  const { rows } = await db.query(`SELECT id FROM videos WHERE youtube_video_id = 'v9'`);
  assert.equal((await api('POST', `/api/admin/videos/${rows[0].id}/unapprove`)).status, 200);
  const hotel = (await api('GET', '/api/admin/emcees?q=hotel')).body;
  assert.equal(hotel.length, 0);
});

test('league page editor saves tournaments, editions and teams, and validates', { skip }, async () => {
  const page = {
    description: 'About the league.',
    banner_url: '/banners/fliptop.jpg',
    founded_year: '2010',
    champions: [
      { series: 'Isabuhay', year: '2013', champion_name: 'Aklas' },
      { series: 'Dos por Dos', year: '2012', champion_name: 'Shehyee & Smugglaz' },
      { series: 'Pedestal', event: 'Pedestal 1', year: '2022', champion_name: 'Class G' },
      { series: 'Pedestal', event: 'Pedestal 2', year: '2022', champion_name: 'Someone' }, // same year, different edition
      { series: '', event: '', year: '', champion_name: '' }, // blank row ignored
    ],
  };
  assert.equal((await api('PUT', '/api/admin/leagues/1', page)).status, 200);
  const saved = (await api('GET', '/api/admin/leagues/1')).body;
  assert.deepEqual(saved.champions.map((c) => [c.series, c.event, c.year, c.champion_name]), [
    ['Isabuhay', null, 2013, 'Aklas'],
    ['Dos por Dos', null, 2012, 'Shehyee & Smugglaz'],
    ['Pedestal', 'Pedestal 1', 2022, 'Class G'],
    ['Pedestal', 'Pedestal 2', 2022, 'Someone'],
  ]);

  const dupe = await api('PUT', '/api/admin/leagues/1', { ...page, champions: [...page.champions, { series: 'Isabuhay', year: '2013', champion_name: 'X' }] });
  assert.equal(dupe.status, 400);
  const noSeries = await api('PUT', '/api/admin/leagues/1', { ...page, champions: [{ series: '', year: '2013', champion_name: 'X' }] });
  assert.equal(noSeries.status, 400);
  const badUrl = await api('PUT', '/api/admin/leagues/1', { ...page, banner_url: 'javascript:alert(1)' });
  assert.equal(badUrl.status, 400);
  assert.equal((await api('GET', '/api/admin/leagues/1')).body.champions.length, 4); // failed saves change nothing
});

test('tournament editor creates, edits and deletes brackets, and validates them', { skip }, async () => {
  const t = {
    league_id: 1, name: 'Dos Por Dos²', series: 'Dos por Dos', year: 2024, size: 4, status: 'finished',
    matches: [
      { round: 2, position: 0, side_a: 'Atoms & Cygnus', side_b: 'A & B', winner: 1 },
      { round: 1, position: 0, side_a: 'Atoms & Cygnus', side_b: 'C & D', winner: 1 },
    ],
  };
  const created = await api('POST', '/api/admin/tournaments', t);
  assert.equal(created.status, 200);
  assert.equal(created.body.slug, 'dos-por-dos-squared-2024');
  const again = await api('POST', '/api/admin/tournaments', t);
  assert.equal(again.body.slug, 'dos-por-dos-squared-2024-2'); // slugs stay unique

  const outside = await api('PUT', `/api/admin/tournaments/${created.body.id}`, { ...t, matches: [{ round: 3, position: 0, side_a: 'X', side_b: 'Y' }] });
  assert.equal(outside.status, 400); // round 3 doesn't exist in a 4-slot bracket
  const emptyWinner = await api('PUT', `/api/admin/tournaments/${created.body.id}`, { ...t, matches: [{ round: 1, position: 0, side_a: 'X', winner: 2 }] });
  assert.equal(emptyWinner.status, 400);
  assert.equal((await api('PUT', `/api/admin/tournaments/${created.body.id}`, { ...t, size: 6 })).status, 400);

  const saved = (await api('GET', `/api/admin/tournaments/${created.body.id}`)).body;
  assert.equal(saved.matches.length, 2); // failed saves change nothing
  assert.equal((await api('GET', '/api/admin/tournaments?league=1')).body.length >= 2, true);
  assert.equal((await api('DELETE', `/api/admin/tournaments/${again.body.id}`)).status, 200);
  assert.equal((await api('GET', `/api/admin/tournaments/${again.body.id}`)).status, 404);
});

test('admin adds a league and a YouTube channel, previews titles, and collects', { skip }, async () => {
  const http = await import('node:http');
  const titles = { kal1: 'Kalye - Alpha vs Bravo', kal2: 'Kalye Live Promo', kal3: 'Something else' };
  const fake = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const ep = url.pathname.split('/').pop();
    let body;
    if (ep === 'channels') body = { items: [{ id: 'UCkalye000000000000000000', snippet: { title: 'Kalye Battles' }, contentDetails: { relatedPlaylists: { uploads: 'UUkalye' } } }] };
    else if (ep === 'playlistItems') body = { items: Object.keys(titles).map((videoId) => ({ contentDetails: { videoId } })) };
    else if (ep === 'videos') body = { items: url.searchParams.get('id').split(',').map((id) => ({ id, snippet: { title: titles[id], thumbnails: {} }, statistics: {} })) };
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
  await new Promise((r) => fake.listen(0, r));
  process.env.YOUTUBE_API_BASE = `http://127.0.0.1:${fake.address().port}`;
  process.env.YOUTUBE_API_KEY = 'test';
  try {
    const league = await api('POST', '/api/admin/leagues', { name: 'Kalye Battle League' });
    assert.equal(league.status, 200);
    assert.equal(league.body.slug, 'kalye-battle-league');
    assert.equal((await api('POST', '/api/admin/leagues', { name: 'kalye battle league' })).status, 409);

    const preview = await api('POST', '/api/admin/sources/preview', { channel: 'https://www.youtube.com/@kalye' });
    assert.equal(preview.body.title, 'Kalye Battles');
    assert.deepEqual(preview.body.titles.map((t) => t.status), ['parsed', 'not_battle', 'needs_review']);
    assert.equal((await api('POST', '/api/admin/sources/preview', { channel: '@kalye', title_pattern: '(bad' })).status, 400);

    const saved = await api('POST', '/api/admin/sources', { league_id: league.body.id, channel: '@kalye' });
    assert.equal(saved.status, 200);
    const sources = (await api('GET', `/api/admin/leagues/${league.body.id}/sources`)).body;
    assert.equal(sources.length, 1);

    const collected = await api('POST', `/api/admin/sources/${saved.body.id}/collect`);
    assert.equal(collected.body.newVideos, 3);
    assert.equal(collected.body.parsed, 1);
    assert.equal((await api('PATCH', `/api/admin/sources/${saved.body.id}`, { active: false })).status, 200);
    assert.equal((await api('GET', `/api/admin/leagues/${league.body.id}/sources`)).body[0].active, false);
  } finally {
    fake.close();
  }
});

test('no login needed on this computer while no admin password is set, never in production', { skip }, async () => {
  const saved = process.env.ADMIN_PASSWORD_HASH;
  const savedCookie = cookie;
  cookie = '';
  try {
    delete process.env.ADMIN_PASSWORD_HASH;
    const me = await api('GET', '/api/auth/me');
    assert.equal(me.status, 200);
    assert.equal(me.body.local, true);
    assert.equal((await api('GET', '/api/admin/videos/counts')).status, 200);

    process.env.NODE_ENV = 'production';
    assert.equal((await api('GET', '/api/admin/videos/counts')).status, 401);
  } finally {
    delete process.env.NODE_ENV;
    process.env.ADMIN_PASSWORD_HASH = saved;
    cookie = savedCookie;
  }
  cookie = '';
  assert.equal((await api('GET', '/api/admin/videos/counts')).status, 401); // password set again: login needed
  cookie = savedCookie;
});

test('remove-non-battles takes approved Sound Check videos off the site', { skip }, async () => {
  const { rows } = await db.query(
    `INSERT INTO videos (youtube_video_id, source_id, title, published_at, parse_status, parsed_json)
     VALUES ('sc1', 1, 'FlipTop Sound Check - Soundy vs Checky', '2026-05-01', 'parsed', $1) RETURNING id`,
    [{ format: '1v1', sides: [[{ name: 'Soundy' }], [{ name: 'Checky' }]] }],
  );
  assert.equal((await api('POST', `/api/admin/videos/${rows[0].id}/approve`)).status, 200);
  const { execFileSync } = await import('node:child_process');
  const run = (args) => execFileSync(process.execPath, ['scripts/remove-non-battles.js', ...args], { env: { ...process.env, DATABASE_URL: DB }, encoding: 'utf8' });
  assert.match(run([]), /would be taken off the site/); // dry run changes nothing
  assert.equal((await db.query(`SELECT parse_status FROM videos WHERE id = $1`, [rows[0].id])).rows[0].parse_status, 'approved');
  assert.match(run(['--yes']), /Removed 1/);
  assert.equal((await db.query(`SELECT parse_status FROM videos WHERE id = $1`, [rows[0].id])).rows[0].parse_status, 'not_battle');
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM battles WHERE video_id = $1`, [rows[0].id])).rows[0].n, 0);
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM emcees WHERE display_name IN ('Soundy', 'Checky')`)).rows[0].n, 0);
});

test('fix-approved repairs glued-on names but never overwrites names fixed by hand', { skip }, async () => {
  const insert = async (yt, title, sides) => (await db.query(
    `INSERT INTO videos (youtube_video_id, source_id, title, published_at, parse_status, parsed_json)
     VALUES ($1, 1, $2, '2019-06-01', 'parsed', $3) RETURNING id`,
    [yt, title, { format: '1v1', sides: sides.map((s) => s.map((name) => ({ name }))) }],
  )).rows[0].id;
  // Approved before the parser fix, with the event glued on.
  const glued = await insert('fx1', 'FlipTop - Sixth Threat vs Poison13 @ Isabuhay 2019 Semi-Finals', [['Sixth Threat'], ['Poison13 @ Isabuhay 2019 Semi-Finals']]);
  await api('POST', `/api/admin/videos/${glued}/approve`);
  // Poison13 already has a clean profile from another battle.
  const other = await insert('fx2', 'FlipTop - Poison13 vs Someone', [['Poison13'], ['Someone']]);
  await api('POST', `/api/admin/videos/${other}/approve`);
  // A battle whose names were corrected by hand at approval: must stay as is.
  const manual = await insert('fx3', 'FlipTop - Wrongname vs Other', [['Wrongname'], ['Other']]);
  await api('POST', `/api/admin/videos/${manual}/approve`, { sides: [['Rightname'], ['Other']] });

  const { execFileSync } = await import('node:child_process');
  const run = (args) => execFileSync(process.execPath, ['scripts/fix-approved.js', ...args], { env: { ...process.env, DATABASE_URL: DB }, encoding: 'utf8' });
  const dry = run([]);
  assert.match(dry, /1 battles would be fixed/);
  assert.match(run(['--yes']), /Fixed 1 of 1/);

  const names = async (videoId) => (await db.query(
    `SELECT e.display_name FROM battles b JOIN battle_participants bp ON bp.battle_id = b.id JOIN emcees e ON e.id = bp.emcee_id
     WHERE b.video_id = $1 ORDER BY bp.side`, [videoId])).rows.map((r) => r.display_name);
  assert.deepEqual(await names(glued), ['Sixth Threat', 'Poison13']);
  assert.deepEqual(await names(manual), ['Rightname', 'Other']);
  const junk = await db.query(`SELECT count(*)::int AS n FROM emcees WHERE display_name LIKE '%@%'`);
  assert.equal(junk.rows[0].n, 0); // the glued profile is gone
  const poison = await db.query(`SELECT count(*)::int AS n FROM emcees WHERE display_name = 'Poison13'`);
  assert.equal(poison.rows[0].n, 1); // joined the existing profile
});

test('remove-shorts measures videos and takes approved Shorts off the site', { skip }, async () => {
  const http = await import('node:http');
  const fake = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const ids = (url.searchParams.get('id') || '').split(',').filter(Boolean);
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
      items: ids.map((id) => ({ id, snippet: { title: 't', thumbnails: {} }, statistics: {}, contentDetails: { duration: id === 'sh1' ? 'PT50S' : 'PT20M' } })),
    }));
  });
  await new Promise((r) => fake.listen(0, r));
  try {
    const add = async (yt, title, sides) => (await db.query(
      `INSERT INTO videos (youtube_video_id, source_id, title, published_at, parse_status, parsed_json)
       VALUES ($1, 1, $2, '2026-03-01', 'parsed', $3) RETURNING id`,
      [yt, title, { format: '1v1', sides: sides.map((s) => s.map((name) => ({ name }))) }],
    )).rows[0].id;
    const short = await add('sh1', 'FlipTop - Shorty vs Clippy', [['Shorty'], ['Clippy']]);
    const full = await add('sh2', 'FlipTop - Fullbattle vs Longform', [['Fullbattle'], ['Longform']]);
    await api('POST', '/api/admin/videos/bulk-approve', { ids: [short, full] });
    await db.query(`UPDATE videos SET duration_seconds = NULL WHERE youtube_video_id IN ('sh1', 'sh2')`);

    // Not execFileSync: it would freeze this process, and the fake YouTube server above lives here.
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const env = { ...process.env, DATABASE_URL: DB, YOUTUBE_API_BASE: `http://127.0.0.1:${fake.address().port}`, YOUTUBE_API_KEY: 'x' };
    const run = async (args) => (await promisify(execFile)(process.execPath, ['scripts/remove-shorts.js', ...args], { env, timeout: 30000 })).stdout;
    assert.match(await run([]), /Shorty vs Clippy \(50s\)/);
    assert.match(await run(['--yes']), /1 taken off the site/);
    const status = async (yt) => (await db.query(`SELECT parse_status FROM videos WHERE youtube_video_id = $1`, [yt])).rows[0].parse_status;
    assert.equal(await status('sh1'), 'not_battle');
    assert.equal(await status('sh2'), 'approved');
    assert.equal((await db.query(`SELECT count(*)::int AS n FROM emcees WHERE display_name IN ('Shorty', 'Clippy')`)).rows[0].n, 0);
  } finally {
    fake.close();
  }
});

test('results: pick a winner, proof defaults to the video, 1v1-only records', { skip }, async () => {
  const pick = await db.query(`SELECT b.id FROM battles b WHERE b.status = 'published' AND b.format = '1v1' ORDER BY b.id LIMIT 1`);
  const battleId = pick.rows[0].id;
  const list = await api('GET', '/api/admin/results?missing=1');
  assert.equal(list.status, 200);
  assert.ok(list.body.items.every((b) => b.winner_side === null && b.format === '1v1'));

  const bad = await api('POST', `/api/admin/battles/${battleId}/result`, { winner_side: 9 });
  assert.equal(bad.status, 400);
  const badLink = await api('POST', `/api/admin/battles/${battleId}/result`, { winner_side: 1, source_url: 'javascript:alert(1)' });
  assert.equal(badLink.status, 400);

  const ok = await api('POST', `/api/admin/battles/${battleId}/result`, { winner_side: 1 });
  assert.equal(ok.status, 200);
  assert.match(ok.body.result_source_url, /^https:\/\/www\.youtube\.com\/watch\?v=/);

  const { rows: [p] } = await db.query(
    `SELECT e.slug FROM battle_participants bp JOIN emcees e ON e.id = bp.emcee_id WHERE bp.battle_id = $1 AND bp.side = 1 LIMIT 1`, [battleId]);
  const profile = await fetch(`${base}/api/public/emcees/${p.slug}`).then((r) => r.json());
  assert.equal(profile.stats.record.wins >= 1, true);
  assert.equal(profile.battles.find((b) => b.id === battleId).result, 'W');

  const cleared = await api('POST', `/api/admin/battles/${battleId}/result`, { winner_side: null });
  assert.equal(cleared.body.winner_side, null);
  const { rows: log } = await db.query(`SELECT action FROM audit_log WHERE entity_id = $1 AND entity = 'battle' ORDER BY id`, [battleId]);
  assert.deepEqual(log.map((l) => l.action).slice(-2), ['set_result', 'clear_result']);
});
