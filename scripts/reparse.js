// Re-runs the parser on videos you haven't approved or rejected yet.
// Use it after the parser or a source's title pattern changes. Costs no YouTube quota.
import { pool, query } from '../src/db.js';
import { parseTitle, normalizeAlias, isShort } from '../src/parser.js';

try {
  const { rows } = await query(
    `SELECT v.id, v.title, v.parse_status, v.duration_seconds, s.title_pattern
     FROM videos v LEFT JOIN sources s ON s.id = v.source_id
     WHERE v.parse_status IN ('parsed', 'needs_review', 'not_battle')`,
  );
  const { rows: aliasRows } = await query('SELECT normalized_alias, emcee_id FROM emcee_aliases');
  const aliases = new Map(aliasRows.map((r) => [r.normalized_alias, r.emcee_id]));

  const updates = rows.map((v) => {
    const r = isShort({ durationSeconds: v.duration_seconds, title: v.title }) ? { status: 'not_battle' } : parseTitle(v.title, v.title_pattern);
    if (!r) return { id: v.id, parse_status: 'needs_review', parsed_json: null };
    if (r.status === 'not_battle') return { id: v.id, parse_status: 'not_battle', parsed_json: null };
    const sides = r.sides.map((side) => side.map((name) => ({ name, emceeId: aliases.get(normalizeAlias(name)) ?? null })));
    const unknown = sides.flat().filter((p) => p.emceeId === null).map((p) => p.name);
    return { id: v.id, parse_status: 'parsed', parsed_json: { format: r.format, sides, unknown } };
  });

  const count = (list) => list.reduce((m, r) => ({ ...m, [r.parse_status]: (m[r.parse_status] ?? 0) + 1 }), {});
  const before = count(rows);
  const after = count(updates);
  for (let i = 0; i < updates.length; i += 500) {
    await query(
      `UPDATE videos v SET parse_status = r.parse_status, parsed_json = r.parsed_json
       FROM jsonb_to_recordset($1::jsonb) AS r(id int, parse_status text, parsed_json jsonb)
       WHERE v.id = r.id`,
      [JSON.stringify(updates.slice(i, i + 500))],
    );
  }
  for (const status of ['parsed', 'not_battle', 'needs_review']) {
    console.log(`${status.padEnd(13)} ${String(before[status] ?? 0).padStart(5)} → ${after[status] ?? 0}`);
  }
} finally {
  await pool.end();
}
