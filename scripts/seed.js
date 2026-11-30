// Seeds the first three leagues. Fill in region/city/coordinates as you confirm them.
import { pool } from '../src/db.js';

const leagues = [
  { name: 'FlipTop', slug: 'fliptop' },
  { name: 'Motus Battle League', slug: 'motus' },
  { name: 'Sunugan', slug: 'sunugan' },
];

for (const l of leagues) {
  await pool.query(
    `INSERT INTO leagues (name, slug) VALUES ($1, $2)
     ON CONFLICT (slug) DO NOTHING`,
    [l.name, l.slug],
  );
}
console.log(`Seeded ${leagues.length} leagues.`);
await pool.end();
