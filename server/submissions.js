// Community submissions: fans send missing battles, results and fixes; the admin accepts or dismisses them.
import { createHash } from 'node:crypto';
import { Router } from 'express';
import { query } from '../src/db.js';
import { getVideos, parseVideoId } from '../src/youtube.js';
import { parseTitle } from '../src/parser.js';
import { HttpError, tx, approveVideo, setBattleResult, renameEmcee, sidesFromText, saveEvent } from './services.js';
import { saveCrew, saveRelease } from './music.js';

export { sidesFromText };

const LIMIT_PER_HOUR = 8;
const LIMIT_PER_DAY = 30;

const text = (v, max) => {
  const s = String(v ?? '').trim();
  if (s.length > max) throw new HttpError(400, `Keep it under ${max} characters`);
  return s;
};
const httpsLink = (v) => {
  const s = text(v, 500);
  if (s && !/^https:\/\/\S+$/.test(s)) throw new HttpError(400, 'Links must start with https://');
  return s;
};

const ipHash = (ip) => createHash('sha256').update(`${ip}|${process.env.JWT_SECRET || 'battlerap'}`).digest('hex').slice(0, 32);

/** Checks and tidies what the public form sent. Returns { type, payload }. */
async function validate(body) {
  const note = text(body.note, 1000);
  switch (body.type) {
    case 'battle': {
      const videoId = parseVideoId(body.url);
      if (!videoId) throw new HttpError(400, 'Paste a YouTube link to the battle');
      const known = await query(
        `SELECT v.parse_status, b.id AS battle_id FROM videos v LEFT JOIN battles b ON b.video_id = v.id AND b.status = 'published'
         WHERE v.youtube_video_id = $1`, [videoId]);
      if (known.rows[0]?.battle_id) throw new HttpError(409, 'That battle is already in the archive', { battleId: known.rows[0].battle_id });
      const names = text(body.names, 200);
      if (names && !sidesFromText(names)) throw new HttpError(400, 'Write the names like "Emcee A vs Emcee B"');
      let leagueId = null;
      if (body.league) {
        const l = await query('SELECT id FROM leagues WHERE slug = $1', [text(body.league, 120)]);
        if (!l.rows.length) throw new HttpError(400, 'Unknown league');
        leagueId = l.rows[0].id;
      }
      return { type: 'battle', payload: { video_id: videoId, names, league_id: leagueId, note } };
    }
    case 'result': {
      const battleId = Number(body.battle_id);
      const b = await query(
        `SELECT b.winner_side, (SELECT max(side) FROM battle_participants WHERE battle_id = b.id) AS sides
         FROM battles b WHERE b.id = $1 AND b.status = 'published'`, [Number.isInteger(battleId) ? battleId : 0]);
      if (!b.rows.length) throw new HttpError(404, 'Battle not found');
      const side = Number(body.winner_side);
      if (!Number.isInteger(side) || side < 1 || side > b.rows[0].sides) throw new HttpError(400, 'Pick who won');
      return { type: 'result', payload: { battle_id: battleId, winner_side: side, proof_url: httpsLink(body.proof_url), note } };
    }
    case 'name': {
      const e = await query('SELECT id, display_name FROM emcees WHERE slug = $1', [text(body.emcee, 120)]);
      if (!e.rows.length) throw new HttpError(404, 'Emcee not found');
      const newName = text(body.new_name, 80);
      if (!newName) throw new HttpError(400, 'Write the correct name');
      if (newName === e.rows[0].display_name) throw new HttpError(400, 'That is already the name shown');
      return { type: 'correction', payload: { kind: 'name', emcee_id: e.rows[0].id, old_name: e.rows[0].display_name, new_name: newName, note } };
    }
    case 'event': {
      const name = text(body.name, 120);
      if (!name) throw new HttpError(400, 'Give the event’s name');
      const date = String(body.date ?? '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(400, 'Pick the date');
      let leagueId = null;
      if (body.league) {
        const l = await query('SELECT id FROM leagues WHERE slug = $1', [text(body.league, 120)]);
        if (!l.rows.length) throw new HttpError(400, 'Unknown league');
        leagueId = l.rows[0].id;
      }
      const card = text(body.card, 2000);
      for (const line of card.split('\n').map((x) => x.trim()).filter(Boolean)) {
        if (!sidesFromText(line)) throw new HttpError(400, `"${line}" should look like "Emcee A vs Emcee B"`);
      }
      return {
        type: 'event',
        payload: { name, date, league_id: leagueId, venue: text(body.venue, 160), city: text(body.city, 120), source_url: httpsLink(body.source_url), card, note },
      };
    }
    case 'music': {
      const kind = body.kind === 'crew' ? 'crew' : 'release';
      const name = text(body.name, 160);
      if (!name) throw new HttpError(400, kind === 'crew' ? 'Write the crew’s name' : 'Write the title');
      const artist = kind === 'release' ? text(body.artist, 200) : null;
      if (kind === 'release' && !artist) throw new HttpError(400, 'Who is it by?');
      const link = httpsLink(body.link);
      if (link && kind === 'release' && !/open\.spotify\.com|youtube\.com|youtu\.be/.test(link)) throw new HttpError(400, 'Use a Spotify or YouTube link');
      const year = body.year ? Number(body.year) : null;
      if (year !== null && (!Number.isInteger(year) || year < 1970 || year > new Date().getFullYear() + 1)) throw new HttpError(400, 'The year should look like 2019');
      return { type: 'music', payload: { kind, name, artist, link, year, members: text(body.members, 1000), note } };
    }
    case 'removal': {
      const page = text(body.page, 300);
      if (!page) throw new HttpError(400, 'Say which page or photo it is about');
      if (!note) throw new HttpError(400, 'Say what should be removed and why');
      const contact = text(body.contact, 200);
      if (!contact) throw new HttpError(400, 'Leave a way to reach you, so we can confirm');
      return { type: 'removal', payload: { kind: 'removal', page, note } };
    }
    case 'line': {
      const lineId = Number(body.line_id);
      const l = await query(
        `SELECT l.id, l.text, l.battle_id FROM transcript_lines l
         JOIN transcripts t ON t.battle_id = l.battle_id AND t.status = 'draft'
         JOIN battles b ON b.id = l.battle_id AND b.status = 'published' WHERE l.id = $1`, [Number.isInteger(lineId) ? lineId : 0]);
      if (!l.rows.length) throw new HttpError(404, 'That line has changed. Reload the page.');
      const fixed = text(body.text, 400).replace(/\s+/g, ' ');
      if (!fixed) throw new HttpError(400, 'Write the line as it was said');
      if (fixed === l.rows[0].text) throw new HttpError(400, 'That is already how the line reads');
      return { type: 'correction', payload: { kind: 'line', battle_id: l.rows[0].battle_id, line_id: lineId, old_text: l.rows[0].text, text: fixed } };
    }
    case 'other': {
      if (!note) throw new HttpError(400, 'Write what should change');
      const battleId = body.battle_id ? Number(body.battle_id) : null;
      return { type: 'correction', payload: { kind: 'other', battle_id: Number.isInteger(battleId) ? battleId : null, page: text(body.page, 200), note } };
    }
    default:
      throw new HttpError(400, 'Unknown kind of submission');
  }
}

export function publicSubmissionsRouter() {
  const r = Router();
  r.post('/submissions', async (req, res) => {
    const body = req.body ?? {};
    // Hidden field only bots fill in. Pretend it worked so they don't adapt.
    if (body.website) return res.status(201).json({ ok: true });
    const hash = ipHash(req.ip);
    // The spam-limit code is only needed for a day; clear older ones.
    await query(`UPDATE submissions SET ip_hash = NULL WHERE ip_hash IS NOT NULL AND created_at < now() - interval '1 day'`);
    const { rows: [recent] } = await query(
      `SELECT count(*) FILTER (WHERE created_at > now() - interval '1 hour')::int AS hour, count(*)::int AS day
       FROM submissions WHERE ip_hash = $1 AND created_at > now() - interval '1 day'`, [hash]);
    if (recent.hour >= LIMIT_PER_HOUR || recent.day >= LIMIT_PER_DAY) {
      throw new HttpError(429, 'You have sent a lot today. Thank you! Please try again later.');
    }
    const { type, payload } = await validate(body);
    await query('INSERT INTO submissions (type, payload_json, contact, ip_hash) VALUES ($1, $2, $3, $4)',
      [type, payload, text(body.contact, 200) || null, hash]);
    res.status(201).json({ ok: true });
  });
  return r;
}

/** Inbox rows with enough context to decide without opening other pages. */
export async function listSubmissions(status) {
  const { rows } = await query(
    `SELECT s.id, s.type, s.payload_json AS payload, s.contact, s.status, s.admin_note, s.created_at,
            b.id AS battle_id, b.title AS battle_title, b.winner_side AS current_winner, v.youtube_video_id AS battle_video,
            (SELECT jsonb_agg(jsonb_build_object('side', x.side, 'names', x.names) ORDER BY x.side) FROM (
               SELECT bp.side, string_agg(e.display_name, ' & ' ORDER BY e.display_name) AS names
               FROM battle_participants bp JOIN emcees e ON e.id = bp.emcee_id
               WHERE bp.battle_id = b.id GROUP BY bp.side) x) AS sides,
            em.display_name AS emcee_name, em.slug AS emcee_slug, l.name AS league_name
     FROM submissions s
     LEFT JOIN battles b ON b.id = (s.payload_json->>'battle_id')::int
     LEFT JOIN videos v ON v.id = b.video_id
     LEFT JOIN emcees em ON em.id = (s.payload_json->>'emcee_id')::int
     LEFT JOIN leagues l ON l.id = (s.payload_json->>'league_id')::int
     WHERE s.status = $1
     ORDER BY CASE WHEN $1 = 'pending' THEN s.created_at END ASC, s.created_at DESC
     LIMIT 200`, [status]);
  return rows;
}

async function finish(client, sub, status, note, applied) {
  await client.query('UPDATE submissions SET status = $2, admin_note = $3 WHERE id = $1', [sub.id, status, note || null]);
  await client.query(
    'INSERT INTO audit_log (action, entity, entity_id, before_json, after_json) VALUES ($1, $2, $3, $4, $5)',
    [status === 'approved' ? 'accept_submission' : 'dismiss_submission', 'submission', sub.id, { status: 'pending' }, { status, applied: applied ?? null }],
  );
}

async function lockPending(client, id) {
  const { rows } = await client.query('SELECT * FROM submissions WHERE id = $1 FOR UPDATE', [id]);
  if (!rows.length) throw new HttpError(404, 'Submission not found');
  if (rows[0].status !== 'pending') throw new HttpError(409, 'This submission was already handled');
  return rows[0];
}

/**
 * Applies a submission. `edits` lets the admin fix it first: names and league_id (battle),
 * winner_side and proof_url (result), new_name (name fix).
 */
export async function acceptSubmission(id, edits = {}) {
  const peek = (await query('SELECT type, payload_json FROM submissions WHERE id = $1', [id])).rows[0];
  if (!peek) throw new HttpError(404, 'Submission not found');

  // Ask YouTube before opening the transaction, so a slow call doesn't hold locks.
  let video = null;
  if (peek.type === 'battle') {
    [video] = await getVideos([peek.payload_json.video_id]).catch((err) => {
      throw new HttpError(502, `Couldn't reach YouTube: ${err.message}`);
    });
    if (!video) throw new HttpError(400, 'That video is private, deleted or not on YouTube any more. Dismiss it instead.');
  }

  return tx(async (client) => {
    const sub = await lockPending(client, id);
    const p = sub.payload_json;
    let applied;
    if (sub.type === 'battle') {
      const src = (await client.query('SELECT id FROM sources WHERE channel_id = $1', [video.channelId])).rows[0];
      const parsed = parseTitle(video.title);
      const ins = await client.query(
        `INSERT INTO videos (youtube_video_id, source_id, title, description, published_at, thumbnail_url, view_count, duration_seconds, parse_status, parsed_json, stats_refreshed_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now())
         ON CONFLICT (youtube_video_id) DO UPDATE SET title = EXCLUDED.title
         RETURNING id, parse_status`,
        [video.youtubeVideoId, src?.id ?? null, video.title, video.description, video.publishedAt, video.thumbnailUrl,
          video.viewCount, video.durationSeconds, parsed?.status === 'parsed' ? 'parsed' : 'needs_review',
          parsed?.status === 'parsed' ? { format: parsed.format, sides: parsed.sides.map((side) => side.map((name) => ({ name, emceeId: null }))), unknown: [] } : null],
      );
      if (ins.rows[0].parse_status === 'approved') throw new HttpError(409, 'That battle is already in the archive');
      const names = edits.names ?? p.names;
      const sides = names ? sidesFromText(names) : undefined;
      if (names && !sides) throw new HttpError(400, 'Write the names like "Emcee A vs Emcee B"');
      const leagueId = edits.league_id !== undefined ? (edits.league_id ? Number(edits.league_id) : null) : p.league_id;
      const out = await approveVideo(client, ins.rows[0].id, { sides, leagueId });
      applied = { battle_id: out.battleId };
    } else if (sub.type === 'result') {
      const res = await setBattleResult(client, p.battle_id, {
        winnerSide: edits.winner_side ?? p.winner_side,
        sourceUrl: edits.proof_url ?? p.proof_url,
      });
      applied = { battle_id: p.battle_id, ...res };
    } else if (sub.type === 'music') {
      const m = { ...p, ...edits };
      if (m.kind === 'crew') {
        const members = String(m.members ?? '').split(/\n|,/).map((x) => x.trim()).filter(Boolean).map((name) => ({ name }));
        const crew = await saveCrew(client, null, { name: m.name, kind: 'crew', members, links: {}, description: null });
        applied = { crew: crew.slug };
      } else {
        const link = String(m.link ?? '');
        const rel = await saveRelease(client, null, {
          title: m.name, artist: m.artist, year: m.year, kind: m.release_kind || 'album',
          spotify_url: /open\.spotify\.com/.test(link) ? link : null,
          youtube_url: /youtube\.com|youtu\.be/.test(link) ? link : null,
          tracks: [],
        });
        applied = { release: rel.slug };
      }
    } else if (sub.type === 'event') {
      const merged = { ...p, ...edits };
      const e = await saveEvent(client, null, merged);
      applied = { event_id: e.id, slug: e.slug };
    } else if (sub.type === 'correction' && p.kind === 'name') {
      await renameEmcee(client, p.emcee_id, edits.new_name ?? p.new_name);
      applied = { emcee_id: p.emcee_id, name: edits.new_name ?? p.new_name };
    } else if (sub.type === 'correction' && p.kind === 'line') {
      const fixed = text(edits.text ?? p.text, 400);
      if (!fixed) throw new HttpError(400, 'Write the line as it was said');
      const { rowCount } = await client.query(
        'UPDATE transcript_lines SET original_text = coalesce(original_text, text), text = $2 WHERE id = $1', [p.line_id, fixed]);
      if (!rowCount) throw new HttpError(409, 'That line is gone. Dismiss this fix.');
      applied = { battle_id: p.battle_id, line_id: p.line_id, text: fixed };
    }
    await finish(client, sub, 'approved', edits.note, applied);
    return { applied: applied ?? null };
  });
}

export async function dismissSubmission(id, note) {
  return tx(async (client) => {
    const sub = await lockPending(client, id);
    await finish(client, sub, 'rejected', text(note, 500));
    return { ok: true };
  });
}
