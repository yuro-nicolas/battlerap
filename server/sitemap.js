// robots.txt and sitemap.xml, so search engines find every battle, emcee, league, tournament and event.
import { query } from '../src/db.js';

const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);

export function robotsTxt(origin) {
  return `User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /api/\n\nSitemap: ${origin}/sitemap.xml\n`;
}

export async function sitemapXml(origin) {
  const [battles, emcees, leagues, tournaments, events, crews, releases] = await Promise.all([
    query(`SELECT id, battle_date FROM battles WHERE status = 'published' ORDER BY id DESC LIMIT 40000`),
    query(`SELECT e.slug, max(b.battle_date) AS last FROM emcees e
           JOIN battle_participants bp ON bp.emcee_id = e.id JOIN battles b ON b.id = bp.battle_id AND b.status = 'published'
           GROUP BY e.id`),
    query(`SELECT l.slug, max(b.battle_date) AS last FROM leagues l JOIN battles b ON b.league_id = l.id AND b.status = 'published' GROUP BY l.id`),
    query(`SELECT slug FROM tournaments WHERE slug IS NOT NULL`),
    query(`SELECT slug, date FROM events WHERE slug IS NOT NULL`),
    query('SELECT slug FROM crews'),
    query('SELECT slug FROM releases'),
  ]);
  const urls = [
    ...['/', '/battles', '/emcees', '/leagues', '/events', '/music', '/about'].map((p) => ({ loc: p })),
    ...crews.rows.map((c) => ({ loc: `/crews/${c.slug}` })),
    ...releases.rows.map((r) => ({ loc: `/releases/${r.slug}` })),
    ...leagues.rows.map((l) => ({ loc: `/leagues/${l.slug}`, lastmod: day(l.last) })),
    ...emcees.rows.map((e) => ({ loc: `/emcees/${e.slug}`, lastmod: day(e.last) })),
    ...tournaments.rows.map((t) => ({ loc: `/tournaments/${t.slug}` })),
    ...events.rows.map((e) => ({ loc: `/events/${e.slug}` })),
    ...battles.rows.map((b) => ({ loc: `/battles/${b.id}`, lastmod: day(b.battle_date) })),
  ].slice(0, 50000); // the most one sitemap file may list
  const body = urls
    .map((u) => `<url><loc>${xmlEsc(origin + encodeURI(u.loc))}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}</url>`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}
