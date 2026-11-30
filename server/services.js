// Everything that changes approved data. Each function runs inside one transaction
// and writes an audit_log row, so every change can be traced and undone.
import { pool } from '../src/db.js';
import { normalizeAlias, formatFor } from '../src/parser.js';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export async function tx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function audit(client, action, entity, entityId, before, after) {
  await client.query(
    'INSERT INTO audit_log (action, entity, entity_id, before_json, after_json) VALUES ($1, $2, $3, $4, $5)',
    [action, entity, entityId, before ?? null, after ?? null],
  );
}

export function slugify(name) {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'emcee';
}

async function uniqueSlug(client, base) {
  const { rows } = await client.query(
    `SELECT slug FROM emcees WHERE slug = $1 OR slug ~ ('^' || $1 || '-[0-9]+$')`,
    [base],
  );
  const taken = new Set(rows.map((r) => r.slug));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

/** Finds an emcee by any alias, or creates one. Returns { id, created }. */
export async function findOrCreateEmcee(client, rawName) {
  const name = String(rawName ?? '').trim();
  const norm = normalizeAlias(name);
  if (!norm) throw new HttpError(400, `"${name}" isn't a usable emcee name`);
  const found = await client.query('SELECT emcee_id FROM emcee_aliases WHERE normalized_alias = $1', [norm]);
  if (found.rows.length) return { id: found.rows[0].emcee_id, created: false };
  const slug = await uniqueSlug(client, slugify(name));
  const { rows } = await client.query(
    'INSERT INTO emcees (display_name, slug) VALUES ($1, $2) RETURNING id',
    [name, slug],
  );
  await client.query(
    'INSERT INTO emcee_aliases (emcee_id, alias, normalized_alias) VALUES ($1, $2, $3)',
    [rows[0].id, name, norm],
  );
  return { id: rows[0].id, created: true };
}

function cleanSides(sides) {
  if (!Array.isArray(sides)) return null;
  const cleaned = sides
    .map((side) => (Array.isArray(side) ? side : [side]).map((n) => String(n ?? '').trim()).filter(Boolean))
    .filter((side) => side.length);
  return cleaned.length >= 2 ? cleaned : null;
}

function sidesFromParsed(parsed) {
  return parsed?.sides?.map((side) => side.map((p) => p.name)) ?? null;
}

/**
 * Turns a staged video into a battle. `sides` overrides what the parser read,
 * e.g. [['Alpha'], ['Bravo']] or [['A', 'B'], ['C', 'D']].
 */
export async function approveVideo(client, videoId, { sides: inputSides } = {}) {
  const { rows } = await client.query(
    `SELECT v.*, s.league_id FROM videos v LEFT JOIN sources s ON s.id = v.source_id
     WHERE v.id = $1 FOR UPDATE OF v`,
    [videoId],
  );
  const video = rows[0];
  if (!video) throw new HttpError(404, 'Video not found');
  if (video.parse_status === 'approved') throw new HttpError(409, 'Already approved');

  const sides = cleanSides(inputSides ?? sidesFromParsed(video.parsed_json));
  if (!sides) throw new HttpError(400, 'A battle needs at least two sides with a name each');
  if (sides.length > 10) throw new HttpError(400, 'A battle can have at most 10 sides');

  const format = formatFor(sides);
  const battle = await client.query(
    `INSERT INTO battles (league_id, title, format, battle_date, video_id)
     VALUES ($1, $2, $3, $4::date, $5) RETURNING id`,
    [video.league_id, video.title, format, video.published_at, video.id],
  );
  const battleId = battle.rows[0].id;

  const resolved = [];
  const seen = new Set();
  for (const [i, side] of sides.entries()) {
    const out = [];
    for (const name of side) {
      const { id, created } = await findOrCreateEmcee(client, name);
      if (seen.has(id)) throw new HttpError(400, `"${name}" appears twice in this battle`);
      seen.add(id);
      await client.query(
        'INSERT INTO battle_participants (battle_id, emcee_id, side) VALUES ($1, $2, $3)',
        [battleId, id, i + 1],
      );
      out.push({ name, emceeId: id, created });
    }
    resolved.push(out);
  }

  const parsed = { format, sides: resolved.map((s) => s.map(({ name, emceeId }) => ({ name, emceeId }))), unknown: [] };
  await client.query(`UPDATE videos SET parse_status = 'approved', parsed_json = $2 WHERE id = $1`, [video.id, parsed]);
  await audit(client, 'approve', 'video', video.id, { parse_status: video.parse_status, parsed_json: video.parsed_json }, { battle_id: battleId, sides: resolved });
  return { battleId, sides: resolved };
}

/** Undoes an approval: removes the battle and any emcee left with no battles. */
export async function unapproveVideo(client, videoId) {
  const { rows } = await client.query('SELECT * FROM videos WHERE id = $1 FOR UPDATE', [videoId]);
  const video = rows[0];
  if (!video) throw new HttpError(404, 'Video not found');
  if (video.parse_status !== 'approved') throw new HttpError(409, 'This video is not approved');

  const battle = await client.query('SELECT id FROM battles WHERE video_id = $1', [videoId]);
  let removedEmcees = [];
  if (battle.rows.length) {
    const battleId = battle.rows[0].id;
    const people = await client.query('SELECT emcee_id FROM battle_participants WHERE battle_id = $1', [battleId]);
    await client.query('DELETE FROM battles WHERE id = $1', [battleId]);
    const orphanIds = people.rows.map((p) => p.emcee_id);
    if (orphanIds.length) {
      const del = await client.query(
        `DELETE FROM emcees e WHERE e.id = ANY($1)
         AND NOT EXISTS (SELECT 1 FROM battle_participants bp WHERE bp.emcee_id = e.id)
         RETURNING id, display_name`,
        [orphanIds],
      );
      removedEmcees = del.rows;
    }
  }
  await client.query(`UPDATE videos SET parse_status = 'parsed' WHERE id = $1`, [videoId]);
  await audit(client, 'unapprove', 'video', videoId, { parse_status: 'approved' }, { parse_status: 'parsed', removed_emcees: removedEmcees });
  return { removedEmcees };
}

const MOVABLE = new Set(['parsed', 'needs_review', 'not_battle', 'rejected']);

/** Moves a video that isn't approved between parsed, needs_review, not_battle and rejected. */
export async function setVideoStatus(client, videoId, status) {
  if (!MOVABLE.has(status)) throw new HttpError(400, `Unknown status "${status}"`);
  const { rows } = await client.query('SELECT parse_status, parsed_json FROM videos WHERE id = $1 FOR UPDATE', [videoId]);
  if (!rows.length) throw new HttpError(404, 'Video not found');
  const before = rows[0].parse_status;
  if (before === 'approved') throw new HttpError(409, 'Undo the approval first');
  if (status === 'parsed' && !rows[0].parsed_json) throw new HttpError(400, 'No names to show. Approve it with names instead');
  await client.query('UPDATE videos SET parse_status = $2 WHERE id = $1', [videoId, status]);
  await audit(client, 'set_status', 'video', videoId, { parse_status: before }, { parse_status: status });
}

/** Renames an emcee and keeps the new spelling as an alias. */
export async function renameEmcee(client, emceeId, displayName) {
  const name = String(displayName ?? '').trim();
  const norm = normalizeAlias(name);
  if (!norm) throw new HttpError(400, 'Enter a name');
  const { rows } = await client.query('SELECT display_name FROM emcees WHERE id = $1 FOR UPDATE', [emceeId]);
  if (!rows.length) throw new HttpError(404, 'Emcee not found');
  const owner = await client.query('SELECT emcee_id FROM emcee_aliases WHERE normalized_alias = $1', [norm]);
  if (owner.rows.length && owner.rows[0].emcee_id !== emceeId) {
    throw new HttpError(409, `That name belongs to another emcee. Merge them instead.`);
  }
  await client.query('UPDATE emcees SET display_name = $2 WHERE id = $1', [emceeId, name]);
  if (!owner.rows.length) {
    await client.query('INSERT INTO emcee_aliases (emcee_id, alias, normalized_alias) VALUES ($1, $2, $3)', [emceeId, name, norm]);
  }
  await audit(client, 'rename', 'emcee', emceeId, { display_name: rows[0].display_name }, { display_name: name });
}

/** Folds `mergeId` into `keepId`: battles and aliases move over, the duplicate is deleted. */
export async function mergeEmcees(client, keepId, mergeId) {
  if (keepId === mergeId) throw new HttpError(400, 'Pick two different emcees');
  const { rows } = await client.query('SELECT * FROM emcees WHERE id = ANY($1) FOR UPDATE', [[keepId, mergeId]]);
  const keep = rows.find((r) => r.id === keepId);
  const merge = rows.find((r) => r.id === mergeId);
  if (!keep || !merge) throw new HttpError(404, 'Emcee not found');

  // Two emcees who battled each other can't be the same person.
  const shared = await client.query(
    `SELECT count(*)::int AS n FROM battle_participants a
     JOIN battle_participants b ON a.battle_id = b.battle_id
     WHERE a.emcee_id = $1 AND b.emcee_id = $2`,
    [keepId, mergeId],
  );
  if (shared.rows[0].n > 0) {
    throw new HttpError(409, `${keep.display_name} and ${merge.display_name} are in the same battle, so they can't be merged`);
  }
  const moved = await client.query('UPDATE battle_participants SET emcee_id = $1 WHERE emcee_id = $2', [keepId, mergeId]);
  await client.query('UPDATE emcee_aliases SET emcee_id = $1 WHERE emcee_id = $2', [keepId, mergeId]);
  await client.query('DELETE FROM emcees WHERE id = $1', [mergeId]);
  await audit(client, 'merge', 'emcee', keepId, { merged: merge }, { kept: keep.display_name, battles_moved: moved.rowCount });
  return { battlesMoved: moved.rowCount };
}

/**
 * Approves many parsed videos with a handful of queries instead of ~10 per video.
 * Videos that can't be approved as read (fewer than two sides, the same emcee twice)
 * are skipped and reported. Runs inside the caller's transaction.
 */
export async function bulkApproveVideos(client, videoIds) {
  const { rows: videos } = await client.query(
    `SELECT v.id, v.title, v.published_at, v.parsed_json, s.league_id
     FROM videos v LEFT JOIN sources s ON s.id = v.source_id
     WHERE v.id = ANY($1) AND v.parse_status = 'parsed'
     FOR UPDATE OF v`,
    [videoIds],
  );

  // 1. Decide which videos can go through, and collect every name.
  const ok = [];
  const failed = [];
  for (const v of videos) {
    const sides = cleanSides(sidesFromParsed(v.parsed_json));
    if (!sides || sides.length > 10) {
      failed.push({ id: v.id, error: 'needs at least two sides with a name each' });
      continue;
    }
    const norms = sides.flat().map(normalizeAlias);
    if (norms.some((n) => !n)) {
      failed.push({ id: v.id, error: 'has a name with no letters or numbers' });
      continue;
    }
    if (new Set(norms).size !== norms.length) {
      failed.push({ id: v.id, error: 'has the same emcee twice' });
      continue;
    }
    ok.push({ ...v, sides });
  }
  if (!ok.length) return { approved: 0, failed, createdEmcees: 0 };

  // 2. Find existing emcees by alias; create the rest in one go.
  const nameByNorm = new Map();
  for (const v of ok) for (const name of v.sides.flat()) {
    const n = normalizeAlias(name);
    if (!nameByNorm.has(n)) nameByNorm.set(n, name); // first spelling seen becomes the display name
  }
  const { rows: existing } = await client.query(
    'SELECT normalized_alias, emcee_id FROM emcee_aliases WHERE normalized_alias = ANY($1)',
    [[...nameByNorm.keys()]],
  );
  const emceeByNorm = new Map(existing.map((r) => [r.normalized_alias, r.emcee_id]));
  const missing = [...nameByNorm.entries()].filter(([n]) => !emceeByNorm.has(n));

  if (missing.length) {
    const { rows: slugRows } = await client.query('SELECT slug FROM emcees');
    const taken = new Set(slugRows.map((r) => r.slug));
    const newEmcees = missing.map(([norm, name]) => {
      const base = slugify(name);
      let slug = base;
      for (let i = 2; taken.has(slug); i++) slug = `${base}-${i}`;
      taken.add(slug);
      return { norm, name, slug };
    });
    const { rows: created } = await client.query(
      `INSERT INTO emcees (display_name, slug)
       SELECT r.name, r.slug FROM jsonb_to_recordset($1::jsonb) AS r(name text, slug text)
       RETURNING id, slug`,
      [JSON.stringify(newEmcees)],
    );
    const idBySlug = new Map(created.map((r) => [r.slug, r.id]));
    for (const e of newEmcees) emceeByNorm.set(e.norm, idBySlug.get(e.slug));
    await client.query(
      `INSERT INTO emcee_aliases (emcee_id, alias, normalized_alias)
       SELECT r.emcee_id, r.alias, r.norm FROM jsonb_to_recordset($1::jsonb) AS r(emcee_id int, alias text, norm text)`,
      [JSON.stringify(newEmcees.map((e) => ({ emcee_id: emceeByNorm.get(e.norm), alias: e.name, norm: e.norm })))],
    );
  }

  // 3. Battles, participants, video statuses and audit rows, each in one statement.
  const { rows: battles } = await client.query(
    `INSERT INTO battles (league_id, title, format, battle_date, video_id)
     SELECT r.league_id, r.title, r.format, r.published_at::date, r.video_id
     FROM jsonb_to_recordset($1::jsonb) AS r(league_id int, title text, format text, published_at timestamptz, video_id int)
     RETURNING id, video_id`,
    [JSON.stringify(ok.map((v) => ({
      league_id: v.league_id, title: v.title, format: formatFor(v.sides), published_at: v.published_at, video_id: v.id,
    })))],
  );
  const battleByVideo = new Map(battles.map((b) => [b.video_id, b.id]));

  const participants = [];
  const updates = [];
  const audits = [];
  for (const v of ok) {
    const battleId = battleByVideo.get(v.id);
    const resolved = v.sides.map((side, i) => side.map((name) => {
      const emceeId = emceeByNorm.get(normalizeAlias(name));
      participants.push({ battle_id: battleId, emcee_id: emceeId, side: i + 1 });
      return { name, emceeId };
    }));
    updates.push({ id: v.id, parsed_json: { format: formatFor(v.sides), sides: resolved, unknown: [] } });
    audits.push({
      entity_id: v.id,
      before_json: { parse_status: 'parsed', parsed_json: v.parsed_json },
      after_json: { battle_id: battleId, sides: resolved, bulk: true },
    });
  }
  await client.query(
    `INSERT INTO battle_participants (battle_id, emcee_id, side)
     SELECT r.battle_id, r.emcee_id, r.side FROM jsonb_to_recordset($1::jsonb) AS r(battle_id int, emcee_id int, side int)`,
    [JSON.stringify(participants)],
  );
  await client.query(
    `UPDATE videos v SET parse_status = 'approved', parsed_json = r.parsed_json
     FROM jsonb_to_recordset($1::jsonb) AS r(id int, parsed_json jsonb) WHERE v.id = r.id`,
    [JSON.stringify(updates)],
  );
  await client.query(
    `INSERT INTO audit_log (action, entity, entity_id, before_json, after_json)
     SELECT 'approve', 'video', r.entity_id, r.before_json, r.after_json
     FROM jsonb_to_recordset($1::jsonb) AS r(entity_id int, before_json jsonb, after_json jsonb)`,
    [JSON.stringify(audits)],
  );

  return { approved: ok.length, failed, createdEmcees: missing.length };
}

/**
 * Saves a league's page: description, banner, tournament name, people and champions.
 * People and champions are replaced as a whole with the lists given.
 */
export async function saveLeaguePage(client, leagueId, input) {
  const text = (v, max = 5000) => {
    const s = String(v ?? '').trim();
    if (s.length > max) throw new HttpError(400, `Text is too long (over ${max} characters)`);
    return s || null;
  };
  const url = (v) => {
    const s = text(v, 1000);
    if (s && !/^(https:\/\/|\/)/.test(s)) throw new HttpError(400, 'Image links must start with https:// or /');
    return s;
  };
  const { rows } = await client.query('SELECT * FROM leagues WHERE id = $1 FOR UPDATE', [leagueId]);
  if (!rows.length) throw new HttpError(404, 'League not found');
  const before = rows[0];

  const founded = input.founded_year ? Number(input.founded_year) : null;
  if (founded !== null && (!Number.isInteger(founded) || founded < 1980 || founded > 2100)) {
    throw new HttpError(400, 'Founded year should be a year like 2010');
  }

  const people = (Array.isArray(input.people) ? input.people : [])
    .map((p) => ({ name: text(p.name, 120), role: text(p.role, 120), photo_url: url(p.photo_url) }))
    .filter((p) => p.name);

  const champions = (Array.isArray(input.champions) ? input.champions : [])
    .map((c) => ({ year: Number(c.year), champion: text(c.champion_name, 120), runner: text(c.runner_up_name, 120) }))
    .filter((c) => c.year || c.champion);
  for (const c of champions) {
    if (!Number.isInteger(c.year) || c.year < 1980 || c.year > 2100) throw new HttpError(400, `"${c.year || ''}" isn't a valid year`);
    if (!c.champion) throw new HttpError(400, `${c.year} needs a champion`);
  }
  const years = champions.map((c) => c.year);
  if (new Set(years).size !== years.length) throw new HttpError(400, 'Each year can only have one champion');

  await client.query(
    `UPDATE leagues SET description = $2, banner_url = $3, tournament_name = $4, founded_year = $5 WHERE id = $1`,
    [leagueId, text(input.description), url(input.banner_url), text(input.tournament_name, 80), founded],
  );
  await client.query('DELETE FROM league_people WHERE league_id = $1', [leagueId]);
  for (const [i, p] of people.entries()) {
    await client.query(
      'INSERT INTO league_people (league_id, name, role, photo_url, position) VALUES ($1, $2, $3, $4, $5)',
      [leagueId, p.name, p.role, p.photo_url, i],
    );
  }
  await client.query('DELETE FROM league_champions WHERE league_id = $1', [leagueId]);
  for (const c of champions) {
    await client.query(
      'INSERT INTO league_champions (league_id, year, champion_name, runner_up_name) VALUES ($1, $2, $3, $4)',
      [leagueId, c.year, c.champion, c.runner],
    );
  }
  await audit(client, 'edit_league', 'league', leagueId,
    { description: before.description, banner_url: before.banner_url },
    { name: before.name, people: people.length, champions: champions.length });
}
