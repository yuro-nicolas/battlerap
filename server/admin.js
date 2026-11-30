import { Router } from 'express';
import { query } from '../src/db.js';
import {
  tx, HttpError, approveVideo, unapproveVideo, setVideoStatus, renameEmcee, mergeEmcees,
} from './services.js';

const PAGE = 50;
const STATUSES = ['parsed', 'needs_review', 'not_battle', 'approved', 'rejected'];
const id = (v) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, 'Bad id');
  return n;
};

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
    const params = [status];
    const where = ['v.parse_status = $1'];
    if (req.query.league) {
      params.push(id(req.query.league));
      where.push(`s.league_id = $${params.length}`);
    }
    if (req.query.q) {
      params.push(`%${String(req.query.q).trim()}%`);
      where.push(`v.title ILIKE $${params.length}`);
    }
    if (req.query.unknown === 'none') {
      where.push(`jsonb_array_length(u.unknown) = 0`);
    }
    params.push(PAGE, (page - 1) * PAGE);
    const { rows } = await query(
      `SELECT v.id, v.youtube_video_id, v.title, v.published_at, v.thumbnail_url, v.view_count,
              v.parse_status, v.parsed_json, u.unknown, l.name AS league, b.id AS battle_id,
              count(*) OVER()::int AS total
       FROM videos v
       LEFT JOIN sources s ON s.id = v.source_id
       LEFT JOIN leagues l ON l.id = s.league_id
       LEFT JOIN battles b ON b.video_id = v.id
       -- Names with no emcee profile yet, worked out now rather than at collect time.
       -- The normalization matches normalizeAlias() except for accents, which are rare in names.
       CROSS JOIN LATERAL (
         SELECT coalesce(jsonb_agg(p->>'name'), '[]'::jsonb) AS unknown
         FROM jsonb_array_elements(coalesce(v.parsed_json->'sides', '[]'::jsonb)) side,
              jsonb_array_elements(side) p
         WHERE NOT EXISTS (
           SELECT 1 FROM emcee_aliases a
           WHERE a.normalized_alias = regexp_replace(lower(p->>'name'), '[^a-z0-9]', '', 'g')
         )
       ) u
       WHERE ${where.join(' AND ')}
       ORDER BY v.published_at DESC NULLS LAST, v.id DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    res.json({ items: rows.map(({ total, ...v }) => v), total: rows[0]?.total ?? 0, page, pageSize: PAGE });
  });

  r.post('/videos/:id/approve', async (req, res) => {
    const result = await tx((c) => approveVideo(c, id(req.params.id), { sides: req.body?.sides }));
    res.json(result);
  });

  // Approves many parsed videos as the parser read them. Each one is its own transaction,
  // so one bad title doesn't block the rest.
  r.post('/videos/bulk-approve', async (req, res) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(id).slice(0, 500) : [];
    if (!ids.length) throw new HttpError(400, 'No videos selected');
    const approved = [];
    const failed = [];
    for (const videoId of ids) {
      try {
        await tx((c) => approveVideo(c, videoId));
        approved.push(videoId);
      } catch (err) {
        failed.push({ id: videoId, error: err.message });
      }
    }
    res.json({ approved: approved.length, failed });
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

  r.get('/audit', async (req, res) => {
    const { rows } = await query('SELECT * FROM audit_log ORDER BY id DESC LIMIT 100');
    res.json(rows);
  });

  return r;
}
