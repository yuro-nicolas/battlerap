// Link previews: Facebook, Messenger, Discord and others read a page's <meta> tags without running
// its JavaScript. So for each page the server fills in the title, description and picture itself.
import { query } from '../src/db.js';

const SITE = 'Battlerap';
const DEFAULT = {
  title: 'Battlerap: Philippine battle rap archive',
  description: "Every Philippine battle rap battle in one place: FlipTop, Motus, Sunugan and more. Look up any emcee's full battle history.",
  image: null,
  type: 'website',
};

const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'Asia/Manila' }) : '');
const year = (d) => (d ? new Date(d).toLocaleDateString('en-PH', { year: 'numeric', timeZone: 'Asia/Manila' }) : '');
const ytThumb = (id, fallback) => (id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : fallback || null);
const list = (items) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
const firstSentence = (text) => {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  const m = t.match(/^(.{40,220}?[.!?])(\s|$)/);
  return m ? m[1] : t.slice(0, 200);
};

const SIDES = `(
  SELECT array_agg(names ORDER BY side) FROM (
    SELECT bp.side, string_agg(e.display_name, ' & ' ORDER BY e.display_name) AS names
    FROM battle_participants bp JOIN emcees e ON e.id = bp.emcee_id
    WHERE bp.battle_id = b.id GROUP BY bp.side) s)`;

async function battleMeta(id) {
  if (!/^\d+$/.test(id)) return null;
  const { rows } = await query(
    `SELECT ${SIDES} AS sides, b.battle_date, l.name AS league, v.youtube_video_id, v.thumbnail_url
     FROM battles b LEFT JOIN leagues l ON l.id = b.league_id LEFT JOIN videos v ON v.id = b.video_id
     WHERE b.id = $1 AND b.status = 'published'`,
    [Number(id)],
  );
  const b = rows[0];
  if (!b?.sides?.length) return null;
  const matchup = b.sides.join(' vs ');
  const where = [b.league, fmtDate(b.battle_date)].filter(Boolean).join(', ');
  return {
    title: matchup,
    description: `${where ? `${where}. ` : ''}Watch the battle and see each emcee's full battle history on Battlerap.`,
    image: ytThumb(b.youtube_video_id, b.thumbnail_url),
    type: 'video.other',
  };
}

async function emceeMeta(slug, origin) {
  const { rows } = await query(
    `SELECT e.display_name AS name, e.slug, e.photo_version,
            count(*)::int AS battles,
            array_agg(DISTINCT l.name) FILTER (WHERE l.name IS NOT NULL) AS leagues,
            min(b.battle_date) AS first, max(b.battle_date) AS last,
            (SELECT v.youtube_video_id FROM battle_participants tp
               JOIN battles tb ON tb.id = tp.battle_id AND tb.status = 'published'
               JOIN videos v ON v.id = tb.video_id
             WHERE tp.emcee_id = e.id ORDER BY tb.battle_date DESC NULLS LAST LIMIT 1) AS cover
     FROM emcees e
     JOIN battle_participants bp ON bp.emcee_id = e.id
     JOIN battles b ON b.id = bp.battle_id AND b.status = 'published'
     LEFT JOIN leagues l ON l.id = b.league_id
     WHERE e.slug = $1 GROUP BY e.id`,
    [slug],
  );
  const e = rows[0];
  if (!e) return null;
  const span = e.first && year(e.first) !== year(e.last) ? `, ${year(e.first)} to ${year(e.last)}` : e.first ? `, ${year(e.first)}` : '';
  const where = e.leagues?.length ? ` in ${list(e.leagues)}` : '';
  return {
    title: e.name,
    description: `${e.battles} ${e.battles === 1 ? 'battle' : 'battles'}${where}${span}. See ${e.name}'s full battle history on Battlerap.`,
    image: e.photo_version > 0 ? `${origin}/media/emcees/${e.slug}?v=${e.photo_version}` : ytThumb(e.cover),
    type: 'profile',
  };
}

async function leagueMeta(slug, origin) {
  const { rows } = await query(
    `SELECT l.name, l.description, l.banner_url, count(b.id)::int AS battles,
            (SELECT v.youtube_video_id FROM battles tb JOIN videos v ON v.id = tb.video_id
             WHERE tb.league_id = l.id AND tb.status = 'published' ORDER BY tb.battle_date DESC NULLS LAST LIMIT 1) AS cover
     FROM leagues l LEFT JOIN battles b ON b.league_id = l.id AND b.status = 'published'
     WHERE l.slug = $1 GROUP BY l.id`,
    [slug],
  );
  const l = rows[0];
  if (!l) return null;
  const banner = l.banner_url ? (l.banner_url.startsWith('/') ? `${origin}${l.banner_url}` : l.banner_url) : null;
  return {
    title: l.name,
    description: l.description ? firstSentence(l.description) : `${l.battles} ${l.name} battles, champions and tournament brackets on Battlerap.`,
    image: banner || ytThumb(l.cover),
    type: 'website',
  };
}

async function tournamentMeta(slug) {
  const { rows } = await query(
    `SELECT t.name, t.event, t.year, t.status, l.name AS league,
            (SELECT CASE m.winner WHEN 1 THEN m.side_a WHEN 2 THEN m.side_b END
             FROM tournament_matches m WHERE m.tournament_id = t.id AND m.round = 1 AND m.position = 0) AS final_winner,
            (SELECT c.champion_name FROM league_champions c
             WHERE c.league_id = t.league_id AND c.series = t.series AND c.year = t.year
             ORDER BY (coalesce(c.event, '') = coalesce(t.event, '')) DESC LIMIT 1) AS listed_champion,
            (SELECT v.youtube_video_id FROM tournament_matches m
               JOIN battles b ON b.league_id = t.league_id AND b.status = 'published'
               JOIN videos v ON v.id = b.video_id
             WHERE m.tournament_id = t.id AND m.round = 1
               AND extract(year FROM b.battle_date) BETWEEN t.year - 1 AND t.year + 1
               AND b.title ILIKE '%' || split_part(coalesce(m.side_a, ''), ' & ', 1) || '%'
               AND b.title ILIKE '%' || split_part(coalesce(m.side_b, ''), ' & ', 1) || '%'
             LIMIT 1) AS final_video
     FROM tournaments t JOIN leagues l ON l.id = t.league_id WHERE t.slug = $1`,
    [slug],
  );
  const t = rows[0];
  if (!t) return null;
  const name = t.event || `${t.name} ${t.year}`;
  const champion = t.final_winner || t.listed_champion;
  const status = t.status === 'ongoing' ? 'Ongoing. ' : champion ? `Champion: ${champion}. ` : '';
  return {
    title: name,
    description: `${status}The full ${t.league} bracket, with every battle, on Battlerap.`,
    image: ytThumb(t.final_video),
    type: 'website',
  };
}

async function eventMeta(slug, origin) {
  const { rows } = await query(
    `SELECT ev.name, ev.date, ev.venue, ev.city, ev.card, ev.poster_url, l.name AS league
     FROM events ev LEFT JOIN leagues l ON l.id = ev.league_id WHERE ev.slug = $1`, [slug]);
  const e = rows[0];
  if (!e) return null;
  const when = new Date(e.date).toLocaleDateString('en-PH', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'Asia/Manila' });
  const where = [e.venue, e.city].filter(Boolean).join(', ');
  const top = (e.card || []).slice(0, 3).map((m) => m.sides.map((s) => s.join(' & ')).join(' vs ')).join('; ');
  const poster = e.poster_url ? (e.poster_url.startsWith('/') ? `${origin}${e.poster_url}` : e.poster_url) : null;
  return {
    title: e.name,
    description: `${when}${where ? ` at ${where}` : ''}.${top ? ` ${top}.` : ''}${e.league ? ` ${e.league} on Battlerap.` : ''}`,
    image: poster,
    type: 'website',
  };
}

// Sent with a 404 status, so search engines drop pages that don't exist.
const NOT_FOUND = { ...DEFAULT, title: 'Page not found', description: 'This page isn’t on Battlerap. Search for an emcee or browse the latest battles.', notFound: true };
const PAGES = new Set(['/', '/battles', '/emcees', '/leagues', '/events', '/map', '/search', '/submit', '/compare', '/about', '/music']);

async function crewMeta(slug, origin) {
  const { rows: [c] } = await query(
    `SELECT c.name, c.kind, c.slug, c.description, c.founded_year, c.image_version,
            (SELECT string_agg(name, ', ' ORDER BY position) FROM (SELECT name, position FROM crew_members WHERE crew_id = c.id ORDER BY position LIMIT 5) m) AS members
     FROM crews c WHERE c.slug = $1`, [slug]);
  if (!c) return null;
  const kind = { crew: 'Crew', group: 'Group', label: 'Label' }[c.kind];
  return {
    title: c.name,
    description: c.description ? firstSentence(c.description) : `${kind}${c.founded_year ? ` since ${c.founded_year}` : ''}.${c.members ? ` With ${c.members}.` : ''} Members, releases and battles on Battlerap.`,
    image: c.image_version > 0 ? `${origin}/media/crews/${c.slug}?v=${c.image_version}` : null,
    type: 'website',
  };
}

async function releaseMeta(slug, origin) {
  const { rows: [r] } = await query(
    `SELECT r.title, r.artist, r.kind, r.year, r.slug, r.cover_version, r.cover_url,
            (SELECT count(*)::int FROM tracks t WHERE t.release_id = r.id) AS tracks,
            (SELECT youtube_id FROM tracks t WHERE t.release_id = r.id AND youtube_id IS NOT NULL ORDER BY position LIMIT 1) AS yt
     FROM releases r WHERE r.slug = $1`, [slug]);
  if (!r) return null;
  const kind = { album: 'Album', ep: 'EP', single: 'Single', mixtape: 'Mixtape' }[r.kind];
  return {
    title: `${r.title} by ${r.artist}`,
    description: `${kind}${r.year ? `, ${r.year}` : ''}${r.tracks > 1 ? `, ${r.tracks} tracks` : ''}. Listen on Battlerap.`,
    image: r.cover_version > 0 ? `${origin}/media/releases/${r.slug}?v=${r.cover_version}` : r.cover_url || ytThumb(r.yt),
    type: 'music.album',
  };
}

/** Preview details for a page address, or the site defaults. Never throws. */
export async function metaFor(rawPath, origin) {
  const path = rawPath.length > 1 ? rawPath.replace(/\/+$/, '') : rawPath;
  try {
    let m;
    if (path === '/admin' || path.startsWith('/admin/')) return { ...DEFAULT, title: 'Admin', private: true };
    if ((m = path.match(/^\/battles\/([^/?#]+)$/))) return (/^\d+$/.test(m[1]) && await battleMeta(m[1])) || NOT_FOUND;
    if ((m = path.match(/^\/emcees\/([^/?#]+)$/))) return (await emceeMeta(decodeURIComponent(m[1]), origin)) ?? NOT_FOUND;
    if ((m = path.match(/^\/leagues\/([^/?#]+)$/))) return (await leagueMeta(decodeURIComponent(m[1]), origin)) ?? NOT_FOUND;
    if ((m = path.match(/^\/tournaments\/([^/?#]+)$/))) return (await tournamentMeta(decodeURIComponent(m[1]))) ?? NOT_FOUND;
    if ((m = path.match(/^\/events\/([^/?#]+)$/))) return (await eventMeta(decodeURIComponent(m[1]), origin)) ?? NOT_FOUND;
    if ((m = path.match(/^\/crews\/([^/?#]+)$/))) return (await crewMeta(decodeURIComponent(m[1]), origin)) ?? NOT_FOUND;
    if ((m = path.match(/^\/releases\/([^/?#]+)$/))) return (await releaseMeta(decodeURIComponent(m[1]), origin)) ?? NOT_FOUND;
    if (path === '/music') return { ...DEFAULT, title: 'Music', description: 'The crews, groups and labels behind Philippine battle rap emcees, and the records they’ve put out.' };
    if (path === '/about') return { ...DEFAULT, title: 'About', description: 'What Battlerap is, where its videos and results come from, and how to ask for a correction or removal.' };
    if (!PAGES.has(path)) return NOT_FOUND;
    if (path === '/events') return { ...DEFAULT, title: 'Events', description: 'Upcoming Philippine battle rap events, with dates, venues and the card.' };
    if (path === '/map') return { ...DEFAULT, title: 'Battle rap map', description: 'Where Philippine battle rap happens: leagues and events across the country.' };
    if (path === '/battles') return { ...DEFAULT, title: 'Battles', description: 'Every Philippine battle rap battle on record, by league, year and emcee.' };
    if (path === '/emcees') return { ...DEFAULT, title: 'Emcees', description: 'Every emcee in Philippine battle rap, sorted by battles, views or name.' };
    if (path === '/leagues') return { ...DEFAULT, title: 'Leagues', description: 'Philippine battle rap leagues: FlipTop, Motus, Sunugan and more, with their champions.' };
  } catch (err) {
    console.error('Link preview lookup failed:', err.message);
  }
  return DEFAULT;
}

export { NOT_FOUND };

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Puts the page's title, description and preview tags into the built index.html. */
export function renderHtml(template, meta, url) {
  const title = meta === DEFAULT || meta.title === DEFAULT.title ? DEFAULT.title : `${meta.title} | ${SITE}`;
  // Pages without their own picture use the site's share image (web/public/og.png).
  const image = meta.image || `${new URL(url).origin}/og.png`;
  // Sizes we know: YouTube's hqdefault thumbnails and our own share image. Banners and posters vary.
  const size = !meta.image ? [1200, 630] : /i\.ytimg\.com\/vi\/[^/]+\/hqdefault/.test(image) ? [480, 360] : null;
  const tags = [
    `<meta property="og:site_name" content="${SITE}" />`,
    `<meta property="og:type" content="${esc(meta.type)}" />`,
    `<meta property="og:title" content="${esc(meta.title)}" />`,
    `<meta property="og:description" content="${esc(meta.description)}" />`,
    `<meta property="og:url" content="${esc(url)}" />`,
    !meta.notFound && !meta.private && `<link rel="canonical" href="${esc(url)}" />`,
    (meta.notFound || meta.private) && '<meta name="robots" content="noindex" />',
    `<meta property="og:image" content="${esc(image)}" />`,
    size && `<meta property="og:image:width" content="${size[0]}" />`,
    size && `<meta property="og:image:height" content="${size[1]}" />`,
    '<meta name="twitter:card" content="summary_large_image" />',
    `<meta name="twitter:title" content="${esc(meta.title)}" />`,
    `<meta name="twitter:description" content="${esc(meta.description)}" />`,
    `<meta name="twitter:image" content="${esc(image)}" />`,
  ].filter(Boolean).join('\n    ');
  return template
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(title)}</title>`)
    .replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${esc(meta.description)}" />`)
    .replace('</head>', `    ${tags}\n  </head>`);
}
