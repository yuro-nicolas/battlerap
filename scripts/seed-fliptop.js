// Fills in FlipTop's league page: description, people and Isabuhay champions.
// Safe to re-run: it replaces FlipTop's people and champions with the lists below.
// After this, edit everything from the admin panel (Leagues tab).
import { pool } from '../src/db.js';

const description = [
  'FlipTop is the first and largest professional rap battle league in the Philippines. '
    + 'Alaric "Anygma" Yuson founded it on February 6, 2010, inspired by the leagues that started abroad in 2008: '
    + 'Grind Time Now in the US, King of the Dot in Canada and Don\'t Flop in the UK.',
  'Its yearly one-on-one tournament, Isabuhay, began in 2013.',
].join('\n\n');

const people = [
  { name: 'Anygma', role: 'Founder and CEO' },
  { name: 'Kuya Kevin', role: null }, // add his role in the admin panel
];

const champions = [
  [2013, 'Aklas', 'BLKD'],
  [2014, 'Batas', 'Melchrist'],
  [2015, 'Batas', 'Romano'],
  [2016, 'Loonie', 'Plazma'],
  [2017, 'Mhot', 'Sur Henyo'],
  [2018, 'Shehyee', 'Pistolero'],
  [2019, 'Sixth Threat', 'Apekz'],
  [2020, 'M Zhayt', 'Lhipkram'],
  [2021, 'J-Blaque', 'Goriong Talas'],
  [2022, 'Pistolero', 'Luxuria'],
  [2023, 'Invictus', 'Hazky'],
  [2024, 'GL', 'Vitrum'],
  [2025, 'Katana', 'Lhipkram'],
];

const client = await pool.connect();
try {
  await client.query('BEGIN');
  const { rows } = await client.query(
    `UPDATE leagues SET description = $1, tournament_name = 'Isabuhay', founded_year = 2010
     WHERE slug = 'fliptop' RETURNING id`,
    [description],
  );
  if (!rows.length) throw new Error('No league with slug "fliptop". Run npm run seed first.');
  const leagueId = rows[0].id;

  await client.query('DELETE FROM league_people WHERE league_id = $1', [leagueId]);
  for (const [i, p] of people.entries()) {
    await client.query(
      'INSERT INTO league_people (league_id, name, role, position) VALUES ($1, $2, $3, $4)',
      [leagueId, p.name, p.role, i],
    );
  }

  await client.query('DELETE FROM league_champions WHERE league_id = $1', [leagueId]);
  for (const [year, champ, runner] of champions) {
    await client.query(
      'INSERT INTO league_champions (league_id, year, champion_name, runner_up_name) VALUES ($1, $2, $3, $4)',
      [leagueId, year, champ, runner],
    );
  }
  await client.query('COMMIT');
  console.log(`FlipTop page filled in: ${people.length} people, ${champions.length} champions.`);
} catch (err) {
  await client.query('ROLLBACK');
  console.error(err.message);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
