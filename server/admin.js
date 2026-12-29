import express, { Router } from 'express';
import { query } from '../src/db.js';
import { getChannel, listUploads, getVideos } from '../src/youtube.js';
import { parseTitle } from '../src/parser.js';
import { collectSource } from '../src/collector.js';
import { listSubmissions, acceptSubmission, dismissSubmission } from './submissions.js';
import { PLACES } from '../src/places.js';
import { musicAdminRouter } from './music.js';
import { callbackUrl, subscribe } from '../src/push.js';
import {
  tx, HttpError, approveVideo, bulkApproveVideos, unapproveVideo, setVideoStatus, renameEmcee, mergeEmcees, saveLeaguePage, saveTournament, deleteTournament, createLeague, setBattleResult, saveEvent, deleteEvent, saveEmceeProfile, saveEmceePhoto, removeEmceePhoto,
} from './services.js';

const PAGE = 50;
const STATUSES = ['parsed', 'needs_review', 'not_battle', 'approved', 'rejected'];
const id = (v) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, 'Bad id');
  return n;
};

const CHUNK = 500; // videos per transaction in bulk approval

const UNKNOWN_LATERAL = `
  CROSS JOIN LATERAL (
    SELECT coalesce(jsonb_agg(p->>'name'), '[]'::jsonb) AS unknown
    FROM jsonb_array_elements(coalesce(v.parsed_json->'sides', '[]'::jsonb)) side,
         jsonb_array_elements(side) p
    WHERE NOT EXISTS (
      SELECT 1 FROM emcee_aliases a
      WHERE a.normalized_alias = regexp_replace(lower(p->>'name'), '[^a-z0-9]', '', 'g')
    )
  ) u`;

/** WHERE clause and params for the queue filters, shared by the list and "approve all". */
function videoFilters(q, status) {
  const params = [status];
  const where = ['v.parse_status = $1'];
  if (q.league) {
    params.push(id(q.league));
    where.push(`s.league_id = $${params.length}`);
  }
  if (q.q) {
    params.push(`%${String(q.q).trim()}%`);
    where.push(`v.title ILIKE $${params.length}`);
  }
  if (q.unknown === 'none') where.push('jsonb_array_length(u.unknown) = 0');
  return { params, where: where.join(' AND ') };
}

async function bulkApproveInChunks(ids) {
  let approved = 0;
  let createdEmcees = 0;
  const failed = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    const res = await tx((c) => bulkApproveVideos(c, ids.slice(i, i + CHUNK)));
    approved += res.approved;
    createdEmcees += res.createdEmcees;
    failed.push(...res.failed);
  }
  return { approved, createdEmcees, failed };
}

export function adminRouter() {
  const r = Router();

  r.get('/leagues', async (req, res) => {
    const { rows } = await query('SELECT id, name, slug FROM leagues ORDER BY name');
    res.json(rows);
  });

  r.get('/videos/counts', async (req, res) => {
    const params = [];
    let where = '';
    if (req.query.league) {
      params.push(id(req.query.league));
      where = 'WHERE s.league_id = $1';
    }
    const { rows } = await query(
      `SELECT v.parse_status, count(*)::int AS n FROM videos v
       LEFT JOIN sources s ON s.id = v.source_id ${where} GROUP BY 1`,
      params,
    );
    res.json(Object.fromEntries(STATUSES.map((s) => [s, rows.find((r) => r.parse_status === s)?.n ?? 0])));
  });

  r.get('/videos', async (req, res) => {
    const status = STATUSES.includes(req.query.status) ? req.query.status : 'parsed';
    const page = Math.max(1, Number(req.query.page) || 1);
    const { params, where } = videoFilters(req.query, status);
    params.push(PAGE, (page - 1) * PAGE);
    const { rows } = await query(
      `SELECT v.id, v.youtube_video_id, v.title, v.published_at, v.thumbnail_url, v.view_count,
              v.parse_status, v.parsed_json, u.unknown, l.name AS league, b.id AS battle_id,
              count(*) OVER()::int AS total
       FROM videos v
       LEFT JOIN sources s ON s.id = v.source_id
       LEFT JOIN leagues l ON l.id = s.league_id
       LEFT JOIN battles b ON b.video_id = v.id
       ${UNKNOWN_LATERAL}
       WHERE ${where}
       ORDER BY v.published_at DESC NULLS LAST, v.id DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    res.json({ items: rows.map(({ total, ...v }) => v), total: rows[0]?.total ?? 0, page, pageSize: PAGE });
  });

  // Approves every parsed video matching the current filters (league, search, no new names).
  r.post('/videos/approve-all', async (req, res) => {
    const { params, where } = videoFilters(req.body ?? {}, 'parsed');
    const { rows } = await query(
      `SELECT v.id FROM videos v LEFT JOIN sources s ON s.id = v.source_id ${UNKNOWN_LATERAL}
       WHERE ${where} ORDER BY v.published_at, v.id`,
      params,
    );
    if (!rows.length) throw new HttpError(400, 'Nothing to approve');
    res.json(await bulkApproveInChunks(rows.map((r) => r.id)));
  });

  r.post('/videos/:id/approve', async (req, res) => {
    const result = await tx((c) => approveVideo(c, id(req.params.id), { sides: req.body?.sides }));
    res.json(result);
  });

  // Approves the ticked videos as the parser read them.
  r.post('/videos/bulk-approve', async (req, res) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(id) : [];
    if (!ids.length) throw new HttpError(400, 'No videos selected');
    res.json(await bulkApproveInChunks(ids));
  });

  r.post('/videos/:id/unapprove', async (req, res) => {
    res.json(await tx((c) => unapproveVideo(c, id(req.params.id))));
  });

  r.post('/videos/:id/status', async (req, res) => {
    await tx((c) => setVideoStatus(c, id(req.params.id), req.body?.status));
    res.json({ ok: true });
  });

  r.get('/emcees', async (req, res) => {
    const params = [];
    let where = '';
    if (req.query.q) {
      params.push(`%${String(req.query.q).trim()}%`);
      where = `WHERE e.display_name ILIKE $1 OR EXISTS (SELECT 1 FROM emcee_aliases a WHERE a.emcee_id = e.id AND a.alias ILIKE $1)`;
    }
    const { rows } = await query(
      `SELECT e.id, e.display_name, e.slug,
              (SELECT count(*)::int FROM battle_participants bp WHERE bp.emcee_id = e.id) AS battles,
              (SELECT array_agg(a.alias ORDER BY a.alias) FROM emcee_aliases a WHERE a.emcee_id = e.id) AS aliases
       FROM emcees e ${where}
       ORDER BY battles DESC, e.display_name
       LIMIT 100`,
      params,
    );
    res.json(rows);
  });

  r.patch('/emcees/:id', async (req, res) => {
    await tx((c) => renameEmcee(c, id(req.params.id), req.body?.display_name));
    res.json({ ok: true });
  });

  r.post('/emcees/merge', async (req, res) => {
    res.json(await tx((c) => mergeEmcees(c, id(req.body?.keepId), id(req.body?.mergeId))));
  });

  r.post('/leagues', async (req, res) => {
    res.json(await tx((c) => createLeague(c, req.body?.name)));
  });

  // YouTube channels a league is collected from.
  r.get('/leagues/:id/sources', async (req, res) => {
    const { rows } = await query(
      `SELECT s.id, s.channel_id, s.channel_title, s.title_pattern, s.active, s.last_checked_at,
              s.push_requested_at, s.push_expires_at, s.push_last_ping_at, s.push_error,
              (SELECT count(*)::int FROM videos v WHERE v.source_id = s.id) AS videos
       FROM sources s WHERE s.league_id = $1 ORDER BY s.id`,
      [id(req.params.id)],
    );
    res.json(rows);
  });

  const validPattern = (pattern) => {
    if (!pattern) return null;
    try {
      const re = new RegExp(pattern, 'i');
      if (!/\(\?<a>/.test(pattern) || !/\(\?<b>/.test(pattern)) throw new Error();
      return re && pattern;
    } catch {
      throw new HttpError(400, 'The title pattern needs to be a valid regex with (?<a>…) and (?<b>…) groups');
    }
  };

  // Looks up a channel and shows how its latest 20 titles would be read. Saves nothing.
  r.post('/sources/preview', async (req, res) => {
    const pattern = validPattern(String(req.body?.title_pattern ?? '').trim() || null);
    const channel = await getChannel(String(req.body?.channel ?? '')).catch((err) => {
      throw new HttpError(400, err.message.startsWith('Can\'t read') ? err.message : `YouTube lookup failed: ${err.message}`);
    });
    if (!channel) throw new HttpError(404, 'YouTube found no channel at that link');
    const first = await listUploads(channel.uploadsPlaylistId, { maxPages: 1 }).next();
    const videos = await getVideos((first.value || []).slice(0, 20));
    const titles = videos.map((v) => {
      const r = parseTitle(v.title, pattern);
      return {
        title: v.title,
        status: !r ? 'needs_review' : r.status,
        sides: r?.sides ?? null,
      };
    });
    const existing = await query('SELECT l.name FROM sources s JOIN leagues l ON l.id = s.league_id WHERE s.channel_id = $1', [channel.channelId]);
    res.json({ ...channel, titles, already_used_by: existing.rows[0]?.name ?? null });
  });

  r.post('/sources', async (req, res) => {
    const leagueId = id(req.body?.league_id);
    const pattern = validPattern(String(req.body?.title_pattern ?? '').trim() || null);
    const channel = await getChannel(String(req.body?.channel ?? ''));
    if (!channel) throw new HttpError(404, 'YouTube found no channel at that link');
    const { rows } = await query(
      `INSERT INTO sources (league_id, channel_id, channel_title, uploads_playlist_id, title_pattern)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (channel_id) DO UPDATE SET league_id = EXCLUDED.league_id, title_pattern = EXCLUDED.title_pattern, active = true
       RETURNING id`,
      [leagueId, channel.channelId, channel.title, channel.uploadsPlaylistId, pattern],
    );
    res.json({ id: rows[0].id, channel_title: channel.title });
  });

  r.patch('/sources/:id', async (req, res) => {
    const sid = id(req.params.id);
    const sets = [];
    const params = [sid];
    if (typeof req.body?.active === 'boolean') { params.push(req.body.active); sets.push(`active = $${params.length}`); }
    if ('title_pattern' in (req.body ?? {})) {
      params.push(validPattern(String(req.body.title_pattern ?? '').trim() || null));
      sets.push(`title_pattern = $${params.length}`);
    }
    if (!sets.length) throw new HttpError(400, 'Nothing to change');
    const { rowCount } = await query(`UPDATE sources SET ${sets.join(', ')} WHERE id = $1`, params);
    if (!rowCount) throw new HttpError(404, 'Channel not found');
    // Pausing stops live updates too; resuming starts them again.
    if (typeof req.body?.active === 'boolean' && callbackUrl()) {
      const { rows: [s] } = await query('SELECT * FROM sources WHERE id = $1', [sid]);
      if (req.body.active || s.push_expires_at) subscribe(s, req.body.active ? 'subscribe' : 'unsubscribe').catch(() => {});
    }
    res.json({ ok: true });
  });

  // Live updates: ask YouTube's hub to start sending a channel's uploads now.
  r.get('/push/status', (req, res) => res.json({ callback: callbackUrl() }));
  r.post('/sources/:id/push', async (req, res) => {
    const { rows: [s] } = await query('SELECT * FROM sources WHERE id = $1', [id(req.params.id)]);
    if (!s) throw new HttpError(404, 'Channel not found');
    if (!s.active) throw new HttpError(400, 'Resume the channel first');
    try {
      res.json(await subscribe(s));
    } catch (err) {
      throw new HttpError(502, err.message);
    }
  });

  // Collects one channel right away. A first run on a big channel can take a minute or two.
  r.post('/sources/:id/collect', async (req, res) => {
    const { rows } = await query('SELECT * FROM sources WHERE id = $1', [id(req.params.id)]);
    if (!rows.length) throw new HttpError(404, 'Channel not found');
    req.setTimeout?.(10 * 60 * 1000);
    res.json(await collectSource(rows[0]));
  });

  r.get('/leagues/:id', async (req, res) => {
    const leagueId = id(req.params.id);
    const { rows } = await query(
      'SELECT id, name, slug, description, banner_url, founded_year, city, region, lat, lng FROM leagues WHERE id = $1',
      [leagueId],
    );
    if (!rows.length) throw new HttpError(404, 'League not found');
    const champions = await query(
      'SELECT series, event, year, champion_name FROM league_champions WHERE league_id = $1 ORDER BY position, id',
      [leagueId],
    );
    res.json({ ...rows[0], champions: champions.rows });
  });

  r.put('/leagues/:id', async (req, res) => {
    await tx((c) => saveLeaguePage(c, id(req.params.id), req.body ?? {}));
    res.json({ ok: true });
  });

  r.get('/tournaments', async (req, res) => {
    const params = [];
    let where = '';
    if (req.query.league) {
      params.push(id(req.query.league));
      where = 'WHERE t.league_id = $1';
    }
    const { rows } = await query(
      `SELECT t.id, t.slug, t.name, t.year, t.size, t.status, t.league_id,
              (SELECT count(*)::int FROM tournament_matches m WHERE m.tournament_id = t.id AND (m.side_a IS NOT NULL OR m.side_b IS NOT NULL)) AS filled
       FROM tournaments t ${where} ORDER BY t.year DESC, t.id DESC`,
      params,
    );
    res.json(rows);
  });

  r.get('/tournaments/:id', async (req, res) => {
    const tid = id(req.params.id);
    const { rows } = await query('SELECT id, slug, league_id, name, series, event, year, size, status FROM tournaments WHERE id = $1', [tid]);
    if (!rows.length) throw new HttpError(404, 'Tournament not found');
    const matches = await query(
      'SELECT round, position, side_a, side_b, winner, battle_id FROM tournament_matches WHERE tournament_id = $1',
      [tid],
    );
    res.json({ ...rows[0], matches: matches.rows });
  });

  r.post('/tournaments', async (req, res) => {
    res.json(await tx((c) => saveTournament(c, null, req.body ?? {})));
  });

  r.put('/tournaments/:id', async (req, res) => {
    res.json(await tx((c) => saveTournament(c, id(req.params.id), req.body ?? {})));
  });

  r.delete('/tournaments/:id', async (req, res) => {
    await tx((c) => deleteTournament(c, id(req.params.id)));
    res.json({ ok: true });
  });

  // Battles for the Results tab: newest first, optionally only those without a result.
  r.get('/results', async (req, res) => {
    const page = Math.max(1, Number(req.query.page) || 1);
    const params = [];
    const where = [`b.status = 'published'`];
    if (req.query.league) { params.push(id(req.query.league)); where.push(`b.league_id = $${params.length}`); }
    if (req.query.missing === '1') where.push('b.winner_side IS NULL');
    if (req.query.format !== 'all') where.push(`b.format = '1v1'`);
    if (req.query.q) {
      params.push(`%${String(req.query.q).trim()}%`);
      where.push(`(b.title ILIKE $${params.length} OR EXISTS (
        SELECT 1 FROM battle_participants p JOIN emcee_aliases a ON a.emcee_id = p.emcee_id
        WHERE p.battle_id = b.id AND a.alias ILIKE $${params.length}))`);
    }
    params.push(PAGE, (page - 1) * PAGE);
    const { rows } = await query(
      `SELECT b.id, b.title, b.format, b.battle_date, b.winner_side, b.result_source_url,
              l.name AS league, v.youtube_video_id, v.thumbnail_url,
              (SELECT jsonb_agg(jsonb_build_object('side', s.side, 'names', s.names) ORDER BY s.side) FROM (
                 SELECT bp.side, string_agg(e.display_name, ' & ' ORDER BY e.display_name) AS names
                 FROM battle_participants bp JOIN emcees e ON e.id = bp.emcee_id
                 WHERE bp.battle_id = b.id GROUP BY bp.side) s) AS sides,
              count(*) OVER()::int AS total
       FROM battles b LEFT JOIN leagues l ON l.id = b.league_id LEFT JOIN videos v ON v.id = b.video_id
       WHERE ${where.join(' AND ')}
       ORDER BY b.battle_date DESC NULLS LAST, b.id DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    const counts = await query(
      `SELECT count(*) FILTER (WHERE winner_side IS NOT NULL)::int AS decided, count(*)::int AS all
       FROM battles WHERE status = 'published' AND format = '1v1'`,
    );
    res.json({ items: rows.map(({ total, ...b }) => b), total: rows[0]?.total ?? 0, page, pageSize: PAGE, counts: counts.rows[0] });
  });

  r.post('/battles/:id/result', async (req, res) => {
    const body = req.body ?? {};
    res.json(await tx((c) => setBattleResult(c, id(req.params.id), { winnerSide: body.winner_side ?? null, sourceUrl: body.source_url })));
  });

  // Inbox of community submissions.
  r.get('/transcripts', async (req, res) => {
    const [totals, items] = await Promise.all([
      query(`SELECT (SELECT count(*)::int FROM transcripts WHERE status = 'draft') AS published,
                    (SELECT count(*)::int FROM transcripts WHERE status = 'held') AS held,
                    (SELECT count(*)::int FROM battles b JOIN videos v ON v.id = b.video_id WHERE b.status = 'published'
                       AND NOT EXISTS (SELECT 1 FROM transcripts t WHERE t.battle_id = b.id)) AS waiting`),
      query(`SELECT t.battle_id, b.title, t.status, t.agreement, t.error, t.updated_at,
                    (SELECT count(*)::int FROM transcript_lines l WHERE l.battle_id = t.battle_id) AS lines,
                    (SELECT count(*)::int FROM transcript_lines l WHERE l.battle_id = t.battle_id AND l.original_text IS NOT NULL) AS fixed
             FROM transcripts t JOIN battles b ON b.id = t.battle_id ORDER BY t.updated_at DESC LIMIT 200`),
    ]);
    res.json({ ...totals.rows[0], items: items.rows });
  });
  // Take a transcript down, or put it (or a held one) up.
  r.post('/transcripts/:id/status', async (req, res) => {
    const status = req.body?.status;
    if (!['draft', 'hidden'].includes(status)) throw new HttpError(400, 'Unknown status');
    const { rows } = await query('SELECT status FROM transcripts WHERE battle_id = $1', [Number(req.params.id) || 0]);
    if (!rows.length) throw new HttpError(404, 'Transcript not found');
    await query('UPDATE transcripts SET status = $2, updated_at = now() WHERE battle_id = $1', [Number(req.params.id), status]);
    await query('INSERT INTO audit_log (action, entity, entity_id, before_json, after_json) VALUES ($1, $2, $3, $4, $5)',
      [status === 'hidden' ? 'hide_transcript' : 'show_transcript', 'transcript', Number(req.params.id), { status: rows[0].status }, { status }]);
    res.json({ status });
  });

  r.get('/submissions/counts', async (req, res) => {
    const { rows } = await query(`SELECT status, count(*)::int AS n FROM submissions GROUP BY status`);
    res.json(Object.fromEntries(rows.map((r) => [r.status, r.n])));
  });
  r.get('/submissions', async (req, res) => {
    const status = ['pending', 'approved', 'rejected'].includes(req.query.status) ? req.query.status : 'pending';
    res.json(await listSubmissions(status));
  });
  r.post('/submissions/:id/accept', async (req, res) => {
    res.json(await acceptSubmission(id(req.params.id), req.body ?? {}));
  });
  r.post('/submissions/:id/dismiss', async (req, res) => {
    res.json(await dismissSubmission(id(req.params.id), req.body?.note));
  });

  r.get('/places', (req, res) => res.json(PLACES));
  r.use('/music', musicAdminRouter());

  // Emcee profiles.
  r.get('/emcees/:id/profile', async (req, res) => {
    const { rows } = await query(
      `SELECT id, display_name, slug, bio, hometown, region, lat, lng, active_since, links, photo_credit,
              CASE WHEN photo_version > 0 THEN '/media/emcees/' || slug || '?v=' || photo_version END AS photo_url
       FROM emcees WHERE id = $1`, [id(req.params.id)]);
    if (!rows.length) throw new HttpError(404, 'Emcee not found');
    res.json(rows[0]);
  });
  r.put('/emcees/:id/profile', async (req, res) => {
    await tx((c) => saveEmceeProfile(c, id(req.params.id), req.body ?? {}));
    res.json({ ok: true });
  });
  r.put('/emcees/:id/photo', express.raw({ type: ['image/webp', 'image/jpeg', 'image/png'], limit: '1100kb' }), async (req, res) => {
    res.json(await tx((c) => saveEmceePhoto(c, id(req.params.id), req.body)));
  });
  r.delete('/emcees/:id/photo', async (req, res) => {
    await tx((c) => removeEmceePhoto(c, id(req.params.id)));
    res.json({ ok: true });
  });

  r.get('/events', async (req, res) => {
    const { rows } = await query(
      `SELECT ev.id, ev.slug, ev.name, ev.date::text AS date, ev.start_time, ev.league_id, ev.venue, ev.city, ev.lat, ev.lng,
              ev.source_url, ev.poster_url, ev.notes, ev.card, l.name AS league
       FROM events ev LEFT JOIN leagues l ON l.id = ev.league_id ORDER BY ev.date DESC, ev.id DESC`);
    res.json(rows);
  });
  r.post('/events', async (req, res) => {
    res.status(201).json(await tx((c) => saveEvent(c, null, req.body ?? {})));
  });
  r.put('/events/:id', async (req, res) => {
    res.json(await tx((c) => saveEvent(c, id(req.params.id), req.body ?? {})));
  });
  r.delete('/events/:id', async (req, res) => {
    await tx((c) => deleteEvent(c, id(req.params.id)));
    res.json({ ok: true });
  });

  r.get('/audit', async (req, res) => {
    const { rows } = await query('SELECT * FROM audit_log ORDER BY id DESC LIMIT 100');
    res.json(rows);
  });

  return r;
}
