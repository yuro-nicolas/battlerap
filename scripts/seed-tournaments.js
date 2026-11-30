// Creates FlipTop's tournaments and fills in each Isabuhay final (champion vs runner-up).
// Safe to re-run: existing tournaments are left alone, and a final is only added to an empty bracket.
// Fill in the rest of each bracket from the admin panel (Tournaments tab).
import { pool } from '../src/db.js';
import { slugify } from '../server/services.js';

// [name, series, year, size, status]
const tournaments = [
  ['Langit Lupa', 'Langit Lupa', 2026, 16, 'ongoing'],
  ['Isabuhay', 'Isabuhay', 2026, 16, 'ongoing'],
  ...[2025, 2024, 2023, 2022, 2021, 2020, 2019, 2018, 2017, 2016, 2015, 2014, 2013]
    .map((y) => ['Isabuhay', 'Isabuhay', y, 16, 'finished']),
  ['Dos Por Dos²', 'Dos por Dos', 2024, 8, 'finished'],
  ['Dos Por Dos', 'Dos por Dos', 2017, 8, 'finished'],
  ['Dos Por Dos', 'Dos por Dos', 2013, 8, 'finished'],
  ['Dos Por Dos', 'Dos por Dos', 2012, 8, 'finished'],
];

// Isabuhay finals: [year, champion, runner-up]
const finals = [
  [2013, 'Aklas', 'BLKD'], [2014, 'Batas', 'Melchrist'], [2015, 'Batas', 'Romano'],
  [2016, 'Loonie', 'Plazma'], [2017, 'Mhot', 'Sur Henyo'], [2018, 'Shehyee', 'Pistolero'],
  [2019, 'Sixth Threat', 'Apekz'], [2020, 'M Zhayt', 'Lhipkram'], [2021, 'J-Blaque', 'Goriong Talas'],
  [2022, 'Pistolero', 'Luxuria'], [2023, 'Invictus', 'Hazky'], [2024, 'GL', 'Vitrum'], [2025, 'Katana', 'Lhipkram'],
];

const client = await pool.connect();
try {
  await client.query('BEGIN');
  const { rows } = await client.query(`SELECT id FROM leagues WHERE slug = 'fliptop'`);
  if (!rows.length) throw new Error('No league with slug "fliptop". Run npm run seed first.');
  const leagueId = rows[0].id;

  let created = 0;
  let finalsAdded = 0;
  for (const [name, series, year, size, status] of tournaments) {
    const slug = slugify(`${name} ${year}`);
    const ins = await client.query(
      `INSERT INTO tournaments (league_id, name, series, year, size, status, slug)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (slug) DO NOTHING RETURNING id`,
      [leagueId, name, series, year, size, status, slug],
    );
    if (ins.rows.length) created++;
    const final = series === 'Isabuhay' && finals.find(([y]) => y === year);
    if (!final) continue;
    const { rows: t } = await client.query('SELECT id FROM tournaments WHERE slug = $1', [slug]);
    const empty = await client.query('SELECT 1 FROM tournament_matches WHERE tournament_id = $1 LIMIT 1', [t[0].id]);
    if (empty.rows.length) continue;
    await client.query(
      `INSERT INTO tournament_matches (tournament_id, round, position, side_a, side_b, winner)
       VALUES ($1, 1, 0, $2, $3, 1)`,
      [t[0].id, final[1], final[2]],
    );
    finalsAdded++;
  }
  await client.query('COMMIT');
  console.log(`Tournaments: ${created} created, ${tournaments.length - created} already there. Finals added: ${finalsAdded}.`);
} catch (err) {
  await client.query('ROLLBACK');
  console.error(err.message);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
