// Fills in the league pages for FlipTop, Motus and Sunugan: description and champions.
// Safe to re-run: it replaces each league's description and champions with what's below.
// After this, edit everything from the admin panel (Leagues tab).
import { pool } from '../src/db.js';

const leagues = {
  fliptop: {
    founded: 2010,
    description: [
      'FlipTop is the first and largest professional rap battle league in the Philippines. '
        + 'Alaric "Anygma" Yuson founded it on February 6, 2010, inspired by the leagues that started abroad in 2008: '
        + 'Grind Time Now in the US, King of the Dot in Canada and Don\'t Flop in the UK.',
      'Its yearly one-on-one tournament, Isabuhay, began in 2013. Dos por Dos is its tag-team tournament.',
    ],
    // [series, year, champion, event]
    champions: [
      ['Isabuhay', 2025, 'Katana'],
      ['Isabuhay', 2024, 'GL'],
      ['Isabuhay', 2023, 'Invictus'],
      ['Isabuhay', 2022, 'Pistolero'],
      ['Isabuhay', 2021, 'J-Blaque'],
      ['Isabuhay', 2020, 'M Zhayt'],
      ['Isabuhay', 2019, 'Sixth Threat'],
      ['Isabuhay', 2018, 'Shehyee'],
      ['Isabuhay', 2017, 'Mhot'],
      ['Isabuhay', 2016, 'Loonie'],
      ['Isabuhay', 2015, 'Batas'],
      ['Isabuhay', 2014, 'Batas'],
      ['Isabuhay', 2013, 'Aklas'],
      ['Dos por Dos', 2024, 'Atoms & Cygnus'],
      ['Dos por Dos', 2017, 'Shernan & M Zhayt'],
      ['Dos por Dos', 2013, 'Frooz & Elbiz'],
      ['Dos por Dos', 2012, 'Shehyee & Smugglaz'],
    ],
  },
  motus: {
    founded: null,
    description: [
      'Motus Battle League is an underground battle rap league, and one of the leagues where emcees build their name before reaching bigger stages.',
      'Its tournament, Pedestal, has crowned a champion every year since 2022.',
    ],
    champions: [
      ['Pedestal', 2025, 'Jabo', 'Pedestal 4'],
      ['Pedestal', 2024, 'Meraj', 'Pedestal 3'],
      ['Pedestal', 2023, '3rdy', 'Pedestal 2'],
      ['Pedestal', 2022, 'Class G', 'Pedestal 1'],
    ],
  },
  sunugan: {
    founded: null,
    description: [
      'Sunugan has run battle rap tournaments since at least 2011, from the Battle Royale events to Sunugan Rakrakan Freestyle.',
      'In 2021 it took battles to the livestreaming app kumu with Sunugan sa Kumu, capped by Sunugan All-Stars, the biggest hip-hop event to take place on the platform.',
    ],
    champions: [
      ['Tournament', 2023, 'Luxuria', 'Sunugan Rakrakan Freestyle'],
      ['Tournament', 2021, 'Zaki', 'Sunugan sa Kumu 2.0'],
      ['Tournament', 2021, 'Pistolero', 'Sunugan sa Kumu 1.0'],
      ['Tournament', 2019, 'Dello', 'Sunugan Rakrakan Freestyle'],
      ['Tournament', 2018, 'Sur Henyo', 'Battle Force Manila'],
      ['Tournament', 2013, 'Apekz', 'Battle Royale – Road to Araneta'],
      ['Tournament', 2011, 'Protege', 'Battle Royale – Twin Towers'],
    ],
  },
};

const client = await pool.connect();
try {
  await client.query('BEGIN');
  for (const [slug, l] of Object.entries(leagues)) {
    const { rows } = await client.query(
      `UPDATE leagues SET description = $2, founded_year = coalesce($3, founded_year), tournament_name = $4
       WHERE slug = $1 RETURNING id`,
      [slug, l.description.join('\n\n'), l.founded, l.champions[0][0]],
    );
    if (!rows.length) throw new Error(`No league with slug "${slug}". Run npm run seed first.`);
    await client.query('DELETE FROM league_champions WHERE league_id = $1', [rows[0].id]);
    for (const [i, [series, year, champion, event]] of l.champions.entries()) {
      await client.query(
        `INSERT INTO league_champions (league_id, series, year, champion_name, event, position)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [rows[0].id, series, year, champion, event ?? null, i],
      );
    }
    console.log(`${slug}: ${l.champions.length} champions`);
  }
  await client.query('COMMIT');
} catch (err) {
  await client.query('ROLLBACK');
  console.error(err.message);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
