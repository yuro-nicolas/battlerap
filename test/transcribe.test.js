// AI transcripts, against a stand-in Gemini.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const DB = process.env.TEST_DATABASE_URL;
const skip = !DB && 'set TEST_DATABASE_URL to run';
let server, base, db, t, ai, accept;
const calls = [];
const models = [];
let busy = 1; // the first request finds the preferred model overloaded
const secs = (s) => Number(s.replace('s', ''));
const mmss = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
const TEXT = (s) => `linya numero ${s} galing sa puso ko ${s * 7} at isip`;

const req = async (path, body) => {
  const res = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const send = (o) => req('/api/public/submissions', o);

before(async () => {
  if (skip) return;
  Object.assign(process.env, { DATABASE_URL: DB, NODE_ENV: 'test', GEMINI_API_KEY: 'k', GEMINI_RETRY_MS: '1' });
  delete process.env.ADMIN_PASSWORD_HASH;
  ai = createServer(async (rq, rs) => {
    let raw = '';
    for await (const c of rq) raw += c;
    const { contents: [{ parts }] } = JSON.parse(raw);
    if (!parts[0].fileData) { // finding where the last round ends
      const first = parts[0].text.match(/^(\d+) \[round .*linya numero 1100 /m);
      return rs.end(JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({ line: first ? Number(first[1]) : -1, kind: 'JUDGING' }) }] } }] }));
    }
    const id = parts[0].fileData.fileUri.split('v=')[1];
    const start = secs(parts[0].videoMetadata.startOffset);
    const end = secs(parts[0].videoMetadata.endOffset);
    const prompt = parts[1].text;
    calls.push({ id, start, end, prompt });
    const reply = (o, reason = 'STOP') => rs.end(JSON.stringify({ candidates: [{ finishReason: reason, content: { parts: [{ text: JSON.stringify(o) }] } }] }));
    if (busy > 0) { busy -= 1; rs.statusCode = 503; return rs.end('{"error":{"message":"high demand"}}'); }
    models.push(rq.url.match(/models\/([^:]+)/)[1]);
    if (id === 'quota000001') { rs.statusCode = 429; return rs.end('{"error":{"message":"Quota exceeded: requests per day"}}'); }
    if (id === 'toolong0001' && end - start > 700) return reply({}, 'MAX_TOKENS');
    if (id === 'blocked0001') return reply({}, 'RECITATION');
    if (prompt.startsWith('Listen')) return reply({ answer: /ONE: .*pusong/.test(prompt) ? 'ONE' : /TWO: .*pusong/.test(prompt) ? 'TWO' : 'UNSURE' });
    const lines = [];
    if (id === 'skipping001' && end - start > 700) return reply({ lines: [{ time: '00:05', round: 1, speaker: 'A', text: 'una' }] });
    for (let s = Math.ceil(start / 5) * 5; s < end; s += 5) {
      const at = id === 'relative001' ? s - start : s; // some answers count from the clip's start
      const text = id === 'guessing001' ? `hula ${calls.length} ${calls.length * s} ${Math.sin(s * calls.length)}` : TEXT(s);
      lines.push({ time: mmss(at), round: 1 + Math.floor(s / 480), speaker: s % 120 < 60 ? 'A' : 'B', text });
    }
    return reply({ lines });
  }).listen(0);
  await new Promise((r) => ai.once('listening', r));
  process.env.GEMINI_API_BASE = `http://127.0.0.1:${ai.address().port}`;
  db = await import('../src/db.js');
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  const schema = await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8');
  await db.query(schema);
  await db.query(schema); // safe to repeat
  await db.query(`INSERT INTO emcees (display_name, slug) VALUES ('Alon', 'alon'), ('Bato', 'bato')`);
  await db.query(`INSERT INTO emcee_aliases (emcee_id, alias, normalized_alias) VALUES (1, 'Alon', 'alon'), (1, 'Alon Bagsik', 'alonbagsik')`);
  for (const [i, v] of ['absolute001', 'relative001', 'guessing001', 'blocked0001'].entries()) {
    await db.query(`INSERT INTO videos (youtube_video_id, title, duration_seconds, view_count, parse_status) VALUES ($1, $1, 1500, $2, 'approved')`, [v, 1000 - i]);
    await db.query(`INSERT INTO battles (title, video_id) VALUES ($1, $2)`, [v, i + 1]);
    await db.query(`INSERT INTO battle_participants VALUES ($1, 1, 1), ($1, 2, 2)`, [i + 1]);
  }
  t = await import('../src/transcribe.js');
  accept = (await import('../server/submissions.js')).acceptSubmission;
  const { createApp } = await import('../server/app.js');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { if (skip) return; server.close(); ai.close(); await db.pool.end(); });

test('times, agreement and round order', { skip }, () => {
  assert.equal(t.toSeconds('1:02:03'), 3723);
  assert.equal(t.toSeconds('soon'), null);
  assert.equal(t.agreementOf('Ako ang hari', 'ako ang HARI!'), 1);
  assert.ok(t.agreementOf('ako ang hari dito', 'wala kang alam sa rap') < 0.3);
  const sides = [{ side: 1 }, { side: 2 }];
  const out = t.cleanChunk({ lines: [
    { time: '00:01', round: 0, speaker: 'HOST', text: 'mic check' }, { time: '00:05', round: 1, speaker: 'A', text: 'una' },
    { time: '00:04', round: 9, speaker: 'B', text: 'dos' }, { time: '00:09', round: 1, speaker: 'Z', text: 'tres' }, { time: 'x', round: 1, speaker: 'A', text: 'wala' },
  ] }, { start: 0, end: 60, sides });
  assert.deepEqual(out.map((l) => [l.start_seconds, l.round, l.side]), [[1, 0, null], [5, 1, 1], [5, 2, 2], [9, 2, null]]);
});

test('publishes good drafts, holds back bad ones, most viewed first', { skip }, async () => {
  const r = await t.transcribeBattles();
  assert.deepEqual([r.done, r.held], [2, 2]);
  const { rows } = await db.query('SELECT battle_id, status, agreement, error FROM transcripts ORDER BY battle_id');
  assert.deepEqual(rows.map((x) => x.status), ['draft', 'draft', 'held', 'held']);
  assert.match(rows[2].error, /two listens/);
  assert.match(rows[3].error, /RECITATION/);
  assert.deepEqual(models.slice(0, 2), ['gemini-3.6-flash', 'gemini-3.8-flash'], 'the backup model steps in, then the preferred one is used again');
  assert.equal(calls[0].id, 'absolute001');
  assert.match(calls[0].prompt, /A = Alon \(also called Alon Bagsik\)/);
  assert.match(calls[2].prompt, /previous part ended in round 3/);
  // Both ways of counting time end up the same, with nothing repeated where clips overlap.
  for (const id of [1, 2]) {
    const { body } = await req(`/api/public/battles/${id}/transcript`);
    assert.deepEqual(body.lines.map((l) => l.at), Array.from({ length: 300 }, (_, i) => i * 5));
    // Judging is its own part, not the tail of the last round.
    assert.deepEqual([body.lines.find((l) => l.at === 1095).round, body.lines.find((l) => l.at === 1100).round, body.lines.at(-1).round], [3, 99, 99]);
  }
  assert.deepEqual((await req('/api/public/battles/3/transcript')).body.lines, []);
  assert.equal((await t.transcribeBattles()).done, 0, 'nothing is done twice in a day');
});

test('fan fixes: checked against the video, applied, and learned from', { skip }, async () => {
  const line = (await req('/api/public/battles/1/transcript')).body.lines[3];
  assert.equal((await send({ type: 'line', line_id: line.id, text: line.text })).status, 400);
  assert.equal((await send({ type: 'line', line_id: 'x', text: 'a' })).status, 404);
  assert.equal((await send({ type: 'line', line_id: line.id, text: line.text.replace('puso', 'pusong') })).status, 201);
  assert.equal((await send({ type: 'line', line_id: line.id + 1, text: 'ibang iba na talaga to' })).status, 201);
  assert.equal((await send({ type: 'line', line_id: line.id + 2, text: `${TEXT(25)} oo` })).status, 201);
  const r = await t.judgeFixes({ accept });
  assert.deepEqual(r, { applied: 1, left: 2 });
  assert.match((await req('/api/public/battles/1/transcript')).body.lines[3].text, /pusong/);
  assert.deepEqual(await t.learnedWords(), ['pusong']);
  assert.equal((await t.judgeFixes({ accept })).left, 0, 'each fix is judged once');
  const pending = (await req('/api/admin/submissions?status=pending')).body;
  assert.equal(pending.length, 2);
  assert.equal((await req(`/api/admin/submissions/${pending[0].id}/accept`, { text: 'ayos na' })).status, 200);
  assert.equal((await req('/api/public/battles/1/transcript')).body.lines[4].text, 'ayos na');
});

test('line search, and hiding a transcript', { skip }, async () => {
  assert.equal((await req('/api/public/lines?q=pusong')).body.items[0].speaker, 'Alon');
  assert.equal((await req('/api/public/lines?q=%25%25%25')).body.items.length, 0);
  assert.equal((await req('/api/admin/transcripts')).body.published, 2);
  assert.equal((await req('/api/admin/transcripts/1/status', { status: 'hidden' })).status, 200);
  assert.deepEqual((await req('/api/public/battles/1/transcript')).body.lines, []);
  assert.equal((await req('/api/public/lines?q=pusong')).body.items.length, 0);
});

test('stops politely when Gemini’s free limit is used up', { skip }, async () => {
  await db.query(`INSERT INTO videos (youtube_video_id, title, duration_seconds, parse_status) VALUES ('quota000001', 'q', 600, 'approved')`);
  await db.query(`INSERT INTO battles (title, video_id) VALUES ('q', 5)`);
  await db.query(`INSERT INTO battle_participants VALUES (5, 1, 1), (5, 2, 2)`);
  const r = await t.transcribeBattles();
  assert.match(r.stopped, /limit/);
  assert.deepEqual(models.slice(-3), ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3-flash-preview'], 'each model is tried once, without waiting');
  assert.equal((await db.query('SELECT 1 FROM transcripts WHERE battle_id = 5')).rowCount, 0, 'tried again later');
});

test('order: trending first, then most viewed, least viewed last', { skip }, async () => {
  await db.query('DELETE FROM battles');
  await db.query('DELETE FROM videos');
  // Oldest favorite, a rising old battle, a new hit, a new upload nobody watches, and one with no views known.
  const V = [['classic', 9000000, 3000, null], ['rising', 500000, 2000, 7000], ['newhit', 300000, 3, null], ['quietnew', 40, 5, 1], ['unknown', null, 900, null], ['older', 20000, 900, null]];
  for (const [title, views, age, gained] of V) {
    const { rows: [v] } = await db.query(`INSERT INTO videos (youtube_video_id, title, duration_seconds, view_count, published_at, parse_status) VALUES ($1, $1, 600, $2, now() - $3 * interval '1 day', 'approved') RETURNING id`, [title, views, age]);
    const { rows: [b] } = await db.query('INSERT INTO battles (title, video_id) VALUES ($1, $2) RETURNING id', [title, v.id]);
    await db.query('INSERT INTO battle_participants VALUES ($1, 1, 1), ($1, 2, 2)', [b.id]);
    if (gained) await db.query('INSERT INTO video_view_history VALUES ($1, current_date - 7, $2), ($1, current_date, $3)', [v.id, views - gained, views]);
  }
  const order = [];
  for (let b = await t.nextBattle(1e6); b; b = await t.nextBattle(1e6)) {
    order.push(b.title);
    await db.query(`INSERT INTO transcripts (battle_id, status) VALUES ($1, 'draft')`, [b.id]);
  }
  assert.deepEqual(order, ['newhit', 'rising', 'classic', 'older', 'quietnew', 'unknown']);
});

test('one requested battle, even ahead of the queue or after being held today', { skip }, async () => {
  const { rows } = await db.query('SELECT id, title FROM battles ORDER BY id');
  const older = rows.find((r) => r.title === 'older').id;
  assert.equal(await t.nextBattle(1e6, older), null, 'already has one');
  await db.query(`UPDATE transcripts SET status = 'held', updated_at = now(), attempts = 5 WHERE battle_id = $1`, [older]);
  assert.equal((await t.nextBattle(1e6, older)).title, 'older');
  assert.equal(await t.nextBattle(1e6), null);
});

test('a part that is too long for one answer is read in halves', { skip }, async () => {
  process.env.GEMINI_MODEL = 'fresh-model'; // the usual ones ran out in an earlier test
  const r = await t.transcribe({ video: 'toolong0001', duration: 1500, sides: [{ side: 1, names: 'A' }, { side: 2, names: 'B' }] });
  assert.deepEqual(r.lines.map((l) => l.start_seconds), Array.from({ length: 300 }, (_, i) => i * 5));
  assert.deepEqual(r.problems, []);
});

test('a battle Gemini skipped through is done again in shorter parts', { skip }, async () => {
  const log = [];
  const r = await t.transcribe({ video: 'skipping001', duration: 1500, sides: [{ side: 1, names: 'A' }, { side: 2, names: 'B' }] }, [], (l) => log.push(l));
  assert.equal(r.lines.length, 300);
  assert.deepEqual(r.problems, []);
  assert.match(log[0], /in 20-minute parts: 61 lines in 6 of 25 minutes/);
});
