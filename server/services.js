// Everything that changes approved data. Each function runs inside one transaction
// and writes an audit_log row, so every change can be traced and undone.
import { pool } from '../src/db.js';
import { normalizeAlias, formatFor } from '../src/parser.js';
import { findPlace } from '../src/places.js';

export class HttpError extends Error {
  constructor(status, message, extra = null) {
    super(message);
    this.status = status;
    this.extra = extra; // sent to the client alongside the message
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
    .replace(/²/g, ' squared')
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
export async function approveVideo(client, videoId, { sides: inputSides, leagueId } = {}) {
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
    [video.league_id ?? leagueId ?? null, video.title, format, video.published_at, video.id],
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
  // Keep any profile details only the duplicate had.
  await client.query(
    `UPDATE emcees k SET bio = coalesce(k.bio, d.bio), hometown = coalesce(k.hometown, d.hometown),
            region = coalesce(k.region, d.region), lat = coalesce(k.lat, d.lat), lng = coalesce(k.lng, d.lng),
            active_since = coalesce(k.active_since, d.active_since), links = d.links || k.links,
            photo_credit = CASE WHEN k.photo_version = 0 THEN d.photo_credit ELSE k.photo_credit END,
            photo_version = CASE WHEN k.photo_version = 0 THEN d.photo_version ELSE k.photo_version END
     FROM emcees d WHERE k.id = $1 AND d.id = $2`, [keepId, mergeId]);
  await client.query(
    `UPDATE emcee_photos SET emcee_id = $1 WHERE emcee_id = $2 AND NOT EXISTS (SELECT 1 FROM emcee_photos WHERE emcee_id = $1)`,
    [keepId, mergeId]);
  await client.query(`INSERT INTO mentions (line_id, kind, target_id, ok) SELECT line_id, kind, $1, ok FROM mentions WHERE kind = 'emcee' AND target_id = $2 ON CONFLICT DO NOTHING`, [keepId, mergeId]);
  await client.query(`DELETE FROM mentions WHERE kind = 'emcee' AND target_id = $1`, [mergeId]);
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
 * Saves a league's page: description, banner and champions.
 * Champions are replaced as a whole with the list given, in that order.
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

  const champions = (Array.isArray(input.champions) ? input.champions : [])
    .map((c) => ({
      series: text(c.series, 80),
      event: text(c.event, 120),
      year: Number(c.year),
      champion: text(c.champion_name, 160),
    }))
    .filter((c) => c.year || c.champion || c.event);
  for (const c of champions) {
    if (!Number.isInteger(c.year) || c.year < 1980 || c.year > 2100) throw new HttpError(400, `"${c.year || ''}" isn't a valid year`);
    if (!c.champion) throw new HttpError(400, `${c.year}${c.event ? ` ${c.event}` : ''} needs a champion`);
    if (!c.series) throw new HttpError(400, `${c.year} ${c.champion} needs a tournament name`);
  }
  const keys = champions.map((c) => `${c.series}|${c.year}|${c.event ?? ''}`);
  if (new Set(keys).size !== keys.length) {
    throw new HttpError(400, 'A tournament can only have one champion per year. Add an edition name to tell two apart');
  }

  // Home town for the map. Coordinates come from the town list, or are typed in for towns not on it.
  const city = text(input.city, 120);
  const typed = input.lat !== '' && input.lat != null && input.lng !== '' && input.lng != null;
  let place = null;
  if (typed) {
    const lat = Number(input.lat), lng = Number(input.lng);
    if (!(lat >= 4 && lat <= 22 && lng >= 114 && lng <= 128)) throw new HttpError(400, 'Those coordinates are outside the Philippines');
    if (!city) throw new HttpError(400, 'Add the town’s name too');
    const known = findPlace(city);
    place = { name: city.split(',')[0].trim(), province: text(input.region, 80) ?? known?.province ?? null, lat, lng };
  } else if (city) {
    place = findPlace(city);
    if (!place) throw new HttpError(400, `"${city}" isn't in the town list yet. Open "Exact map spot" and add its coordinates`);
  }
  await client.query(
    `UPDATE leagues SET description = $2, banner_url = $3, tournament_name = $4, founded_year = $5,
            city = $6, region = $7, lat = $8, lng = $9 WHERE id = $1`,
    [leagueId, text(input.description), url(input.banner_url), text(input.tournament_name, 80), founded,
      place?.name ?? null, place?.province ?? null, place?.lat ?? null, place?.lng ?? null],
  );
  await client.query('DELETE FROM league_champions WHERE league_id = $1', [leagueId]);
  for (const [i, c] of champions.entries()) {
    await client.query(
      `INSERT INTO league_champions (league_id, series, event, year, champion_name, position)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [leagueId, c.series, c.event, c.year, c.champion, i],
    );
  }
  await audit(client, 'edit_league', 'league', leagueId,
    { description: before.description, banner_url: before.banner_url },
    { name: before.name, champions: champions.length });
}

const BRACKET_SIZES = [2, 4, 8, 16, 32];
export const roundsFor = (size) => Math.log2(size);

/** Creates (id = null) or updates a tournament and its whole bracket. Returns its id and slug. */
export async function saveTournament(client, tournamentId, input) {
  const text = (v, max = 120) => {
    const s = String(v ?? '').trim();
    if (s.length > max) throw new HttpError(400, `Text is too long (over ${max} characters)`);
    return s || null;
  };
  const leagueId = Number(input.league_id);
  const name = text(input.name);
  const year = Number(input.year);
  const size = Number(input.size);
  const status = ['upcoming', 'ongoing', 'finished'].includes(input.status) ? input.status : 'finished';
  if (!name) throw new HttpError(400, 'Give the tournament a name, e.g. Isabuhay');
  if (!Number.isInteger(year) || year < 1980 || year > 2100) throw new HttpError(400, 'Year should look like 2025');
  if (!BRACKET_SIZES.includes(size)) throw new HttpError(400, `Bracket size must be one of ${BRACKET_SIZES.join(', ')}`);
  const league = await client.query('SELECT id FROM leagues WHERE id = $1', [leagueId]);
  if (!league.rows.length) throw new HttpError(400, 'Pick a league');

  const rounds = roundsFor(size);
  const matches = (Array.isArray(input.matches) ? input.matches : []).map((m) => ({
    round: Number(m.round),
    position: Number(m.position),
    side_a: text(m.side_a, 160),
    side_b: text(m.side_b, 160),
    winner: m.winner === 1 || m.winner === 2 ? m.winner : null,
    battle_id: m.battle_id ? Number(m.battle_id) : null,
  })).filter((m) => m.side_a || m.side_b || m.battle_id);
  const seen = new Set();
  for (const m of matches) {
    if (!Number.isInteger(m.round) || m.round < 1 || m.round > rounds) throw new HttpError(400, 'A match is outside the bracket. Check the bracket size');
    if (!Number.isInteger(m.position) || m.position < 0 || m.position >= 2 ** (m.round - 1)) throw new HttpError(400, 'A match is outside the bracket');
    const key = `${m.round}:${m.position}`;
    if (seen.has(key)) throw new HttpError(400, 'Two matches share the same slot');
    seen.add(key);
    if (m.winner && !(m.winner === 1 ? m.side_a : m.side_b)) throw new HttpError(400, 'A winner was picked for an empty side');
  }

  const series = text(input.series, 80) || name;
  const event = text(input.event);
  const base = slugify(`${name} ${year}`);
  let slug = base;
  for (let i = 2; ; i++) {
    const clash = await client.query('SELECT id FROM tournaments WHERE slug = $1 AND id IS DISTINCT FROM $2', [slug, tournamentId]);
    if (!clash.rows.length) break;
    slug = `${base}-${i}`;
  }

  let id = tournamentId;
  if (id) {
    const upd = await client.query(
      `UPDATE tournaments SET league_id = $2, name = $3, year = $4, size = $5, status = $6, series = $7, event = $8, slug = $9
       WHERE id = $1 RETURNING id`,
      [id, leagueId, name, year, size, status, series, event, slug],
    );
    if (!upd.rows.length) throw new HttpError(404, 'Tournament not found');
  } else {
    const ins = await client.query(
      `INSERT INTO tournaments (league_id, name, year, size, status, series, event, slug)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [leagueId, name, year, size, status, series, event, slug],
    );
    id = ins.rows[0].id;
  }

  await client.query('DELETE FROM tournament_matches WHERE tournament_id = $1', [id]);
  for (const m of matches) {
    await client.query(
      `INSERT INTO tournament_matches (tournament_id, round, position, side_a, side_b, winner, battle_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [id, m.round, m.position, m.side_a, m.side_b, m.winner, m.battle_id],
    );
  }
  await audit(client, tournamentId ? 'edit_tournament' : 'create_tournament', 'tournament', id, null, { name, year, matches: matches.length });
  return { id, slug };
}

export async function deleteTournament(client, tournamentId) {
  const { rows } = await client.query('DELETE FROM tournaments WHERE id = $1 RETURNING name, year', [tournamentId]);
  if (!rows.length) throw new HttpError(404, 'Tournament not found');
  await audit(client, 'delete_tournament', 'tournament', tournamentId, rows[0], null);
}

/** Creates a league from its name. Returns { id, slug }. */
export async function createLeague(client, rawName) {
  const name = String(rawName ?? '').trim();
  if (!name) throw new HttpError(400, 'Type the league name');
  if (name.length > 80) throw new HttpError(400, 'That name is too long');
  const dupe = await client.query('SELECT 1 FROM leagues WHERE lower(name) = lower($1)', [name]);
  if (dupe.rows.length) throw new HttpError(409, `${name} is already a league`);
  const base = slugify(name).replace(/^emcee$/, 'league');
  let slug = base;
  for (let i = 2; (await client.query('SELECT 1 FROM leagues WHERE slug = $1', [slug])).rows.length; i++) slug = `${base}-${i}`;
  const { rows } = await client.query('INSERT INTO leagues (name, slug) VALUES ($1, $2) RETURNING id, slug', [name, slug]);
  await audit(client, 'create_league', 'league', rows[0].id, null, { name });
  return rows[0];
}

/**
 * Records who won a battle. `winnerSide` is the side number (1, 2…), or null to clear the result.
 * A result always needs a link to proof; it defaults to the battle's own video, where the judges announce it.
 */
export async function setBattleResult(client, battleId, { winnerSide, sourceUrl, auto = false, votes = null, onlyIfEmpty = false }) {
  const { rows } = await client.query(
    `SELECT b.id, b.winner_side, b.result_source_url, v.youtube_video_id,
            (SELECT max(side) FROM battle_participants WHERE battle_id = b.id) AS sides
     FROM battles b LEFT JOIN videos v ON v.id = b.video_id WHERE b.id = $1 FOR UPDATE OF b`,
    [battleId],
  );
  const b = rows[0];
  if (!b) throw new HttpError(404, 'Battle not found');
  if (onlyIfEmpty && b.winner_side) return { winner_side: b.winner_side, result_source_url: b.result_source_url };
  let side = null;
  let source = null;
  if (winnerSide !== null && winnerSide !== undefined) {
    side = Number(winnerSide);
    if (!Number.isInteger(side) || side < 1 || side > b.sides) throw new HttpError(400, 'Pick one of the sides');
    source = String(sourceUrl ?? '').trim() || (b.youtube_video_id ? `https://www.youtube.com/watch?v=${b.youtube_video_id}` : '');
    if (!source) throw new HttpError(400, 'Add a link that shows the result');
    if (!/^https:\/\/\S+$/.test(source) || source.length > 500) throw new HttpError(400, 'The proof link must be a full https:// link');
  }
  await client.query('UPDATE battles SET winner_side = $2, result_source_url = $3, result_auto = $4, votes = $5 WHERE id = $1',
    [battleId, side, source, auto && side !== null, side ? votes : null]);
  await audit(client, side ? 'set_result' : 'clear_result', 'battle', battleId,
    { winner_side: b.winner_side, result_source_url: b.result_source_url },
    { winner_side: side, result_source_url: source, auto });
  return { winner_side: side, result_source_url: source };
}

/** "A & B vs C" → [['A','B'],['C']]; null if fewer than two sides. */
export function sidesFromText(value) {
  const sides = String(value ?? '')
    .split(/\s+(?:vs\.?|v\.?)\s+/i)
    .map((side) => side.split(/\s*(?:&|\/|,|\band\b)\s*/i).map((n) => n.trim()).filter(Boolean))
    .filter((side) => side.length);
  return sides.length >= 2 ? sides : null;
}

/**
 * Creates (id = null) or updates an event. `card` is a list of matchups, as text ("A vs B")
 * or as sides ([['A'], ['B']]). Coordinates come from the city when not given.
 */
export async function saveEvent(client, eventId, input) {
  const text = (v, max = 200) => {
    const s = String(v ?? '').trim();
    if (s.length > max) throw new HttpError(400, `Text is too long (over ${max} characters)`);
    return s || null;
  };
  const link = (v) => {
    const s = text(v, 1000);
    if (s && !/^https:\/\/\S+$/.test(s)) throw new HttpError(400, 'Links must start with https://');
    return s;
  };
  const name = text(input.name, 120);
  if (!name) throw new HttpError(400, 'Give the event a name');
  const date = String(input.date ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) throw new HttpError(400, 'Pick the event date');
  const leagueId = input.league_id ? Number(input.league_id) : null;
  if (leagueId && !(await client.query('SELECT 1 FROM leagues WHERE id = $1', [leagueId])).rows.length) throw new HttpError(400, 'Unknown league');

  const city = text(input.city, 120);
  let lat = input.lat === '' || input.lat == null ? null : Number(input.lat);
  let lng = input.lng === '' || input.lng == null ? null : Number(input.lng);
  if ((lat === null) !== (lng === null)) throw new HttpError(400, 'Fill in both latitude and longitude, or neither');
  if (lat !== null && !(lat >= 4 && lat <= 22 && lng >= 114 && lng <= 128)) throw new HttpError(400, 'Those coordinates are outside the Philippines');
  if (lat === null && city) ({ lat = null, lng = null } = findPlace(city) ?? {});

  const raw = Array.isArray(input.card) ? input.card : String(input.card ?? '').split('\n');
  const card = [];
  for (const item of raw) {
    if (Array.isArray(item?.sides) || Array.isArray(item)) {
      const sides = (item.sides ?? item).map((side) => side.map((n) => String(n).trim()).filter(Boolean)).filter((x) => x.length);
      if (sides.length >= 2) card.push({ sides });
      continue;
    }
    const line = String(item ?? '').trim();
    if (!line) continue;
    const sides = sidesFromText(line);
    if (!sides) throw new HttpError(400, `"${line}" should look like "Emcee A vs Emcee B"`);
    card.push({ sides });
  }
  if (card.length > 40) throw new HttpError(400, 'A card can have at most 40 matchups');

  const fields = [name, date, leagueId, text(input.venue, 160), city, lat, lng, text(input.start_time, 40),
    link(input.source_url), link(input.poster_url), text(input.notes, 2000), JSON.stringify(card)];
  if (eventId) {
    const { rows } = await client.query('SELECT name, date FROM events WHERE id = $1 FOR UPDATE', [eventId]);
    if (!rows.length) throw new HttpError(404, 'Event not found');
    await client.query(
      `UPDATE events SET name = $2, date = $3, league_id = $4, venue = $5, city = $6, lat = $7, lng = $8,
              start_time = $9, source_url = $10, poster_url = $11, notes = $12, card = $13 WHERE id = $1`,
      [eventId, ...fields],
    );
    await audit(client, 'edit_event', 'event', eventId, rows[0], { name, date, card: card.length });
    const { rows: [e] } = await client.query('SELECT id, slug FROM events WHERE id = $1', [eventId]);
    return e;
  }
  const base = slugify(name) || 'event';
  let slug = base;
  for (let i = 2; (await client.query('SELECT 1 FROM events WHERE slug = $1', [slug])).rows.length; i += 1) {
    slug = i === 2 && !base.includes(date.slice(0, 4)) ? `${base}-${date.slice(0, 4)}` : `${base}-${i}`;
  }
  const { rows: [e] } = await client.query(
    `INSERT INTO events (name, date, league_id, venue, city, lat, lng, start_time, source_url, poster_url, notes, card, slug)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id, slug`,
    [...fields, slug],
  );
  await audit(client, 'add_event', 'event', e.id, null, { name, date, card: card.length });
  return e;
}

export async function deleteEvent(client, eventId) {
  const { rows } = await client.query('DELETE FROM events WHERE id = $1 RETURNING name, date', [eventId]);
  if (!rows.length) throw new HttpError(404, 'Event not found');
  await audit(client, 'delete_event', 'event', eventId, rows[0], null);
}

export const LINK_KINDS = ['facebook', 'instagram', 'youtube', 'spotify', 'tiktok', 'x'];

/** Saves an emcee's bio, hometown, active-since year and links. */
export async function saveEmceeProfile(client, emceeId, input) {
  const text = (v, max) => {
    const s = String(v ?? '').trim();
    if (s.length > max) throw new HttpError(400, `Keep it under ${max} characters`);
    return s || null;
  };
  const { rows } = await client.query('SELECT bio, hometown, links FROM emcees WHERE id = $1 FOR UPDATE', [emceeId]);
  if (!rows.length) throw new HttpError(404, 'Emcee not found');

  const since = input.active_since ? Number(input.active_since) : null;
  if (since !== null && (!Number.isInteger(since) || since < 1990 || since > new Date().getFullYear())) {
    throw new HttpError(400, 'Active since should be a year like 2012');
  }

  const town = text(input.hometown, 120);
  let place = null;
  const typed = input.lat !== '' && input.lat != null && input.lng !== '' && input.lng != null;
  if (typed) {
    const lat = Number(input.lat), lng = Number(input.lng);
    if (!(lat >= 4 && lat <= 22 && lng >= 114 && lng <= 128)) throw new HttpError(400, 'Those coordinates are outside the Philippines');
    if (!town) throw new HttpError(400, 'Add the town’s name too');
    place = { name: town.split(',')[0].trim(), province: text(input.region, 80) ?? findPlace(town)?.province ?? null, lat, lng };
  } else if (town) {
    // Unknown towns are fine for a profile: they just don't get a map spot.
    const known = findPlace(town);
    place = known ?? { name: town.split(',')[0].trim(), province: text(input.region, 80) ?? (town.split(',')[1]?.trim() || null), lat: null, lng: null };
  }

  const links = {};
  for (const kind of LINK_KINDS) {
    const v = text(input.links?.[kind], 300);
    if (!v) continue;
    if (!/^https:\/\/\S+$/.test(v)) throw new HttpError(400, `The ${kind === 'x' ? 'X' : kind[0].toUpperCase() + kind.slice(1)} link must start with https://`);
    links[kind] = v;
  }

  const bio = text(input.bio, 1500);
  await client.query(
    `UPDATE emcees SET bio = $2, hometown = $3, region = $4, lat = $5, lng = $6, active_since = $7, links = $8, photo_credit = $9 WHERE id = $1`,
    [emceeId, bio, place?.name ?? null, place?.province ?? null, place?.lat ?? null, place?.lng ?? null, since, links, text(input.photo_credit, 160)],
  );
  await audit(client, 'edit_profile', 'emcee', emceeId, { bio: rows[0].bio, hometown: rows[0].hometown }, { bio, hometown: place?.name ?? null });
}

const IMAGE_TYPES = [
  ['image/webp', (b) => b.slice(0, 4).toString('latin1') === 'RIFF' && b.slice(8, 12).toString('latin1') === 'WEBP'],
  ['image/jpeg', (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ['image/png', (b) => b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))],
];

/** The image's type, after checking it really is a JPG, PNG or WebP under 1 MB. */
export function imageType(buffer) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw new HttpError(400, 'Choose a photo');
  if (buffer.length > 1024 * 1024) throw new HttpError(400, 'That photo is too big. Keep it under 1 MB');
  const mime = IMAGE_TYPES.find(([, test]) => test(buffer))?.[0];
  if (!mime) throw new HttpError(400, 'Use a JPG, PNG or WebP photo');
  return mime;
}

/** Stores an emcee's photo (already cropped and resized in the browser). */
export async function saveEmceePhoto(client, emceeId, buffer) {
  const mime = imageType(buffer);
  const { rows } = await client.query('UPDATE emcees SET photo_version = photo_version + 1 WHERE id = $1 RETURNING photo_version, slug', [emceeId]);
  if (!rows.length) throw new HttpError(404, 'Emcee not found');
  await client.query(
    `INSERT INTO emcee_photos (emcee_id, mime, image) VALUES ($1, $2, $3)
     ON CONFLICT (emcee_id) DO UPDATE SET mime = EXCLUDED.mime, image = EXCLUDED.image, updated_at = now()`,
    [emceeId, mime, buffer],
  );
  await audit(client, 'set_photo', 'emcee', emceeId, null, { bytes: buffer.length, mime });
  return { photo_url: `/media/emcees/${rows[0].slug}?v=${rows[0].photo_version}` };
}

export async function removeEmceePhoto(client, emceeId) {
  const { rowCount } = await client.query('DELETE FROM emcee_photos WHERE emcee_id = $1', [emceeId]);
  await client.query('UPDATE emcees SET photo_version = 0, photo_credit = NULL WHERE id = $1', [emceeId]);
  if (rowCount) await audit(client, 'remove_photo', 'emcee', emceeId, null, null);
}

/** "a,b" or ?x=a&x=b → ['a', 'b'] (filters that take several choices). */
export const many = (v) => [...new Set([v ?? ''].flat().join(',').split(',').map((x) => x.trim()).filter(Boolean))].slice(0, 50);
