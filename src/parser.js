// Turns a battle video title into emcee names. No AI: regex plus rules.
// Anything it can't read returns null and goes to manual review.

const NOT_BATTLE = new RegExp(
  '\\b(' + [
    // general
    'trailer', 'teaser', 'highlights?', 'announcement', 'behind the scenes', 'bts', 'recap',
    'interviews?', 'podcast', 'live', 'promo', 'write ?off', 'video flyer', 'flyer',
    'tournament', 'roster', 'reveal', 'tribute', 'anniversary', 'party', 'festival', 'radio', 'mix',
    'analysis', 'wins?', 'warns', 'clashes', 'tryouts?', 'hip ?hop history', 'hosts',
    // league shows and segments
    'anygma machine', 'silip', 'abangan', 'unggoy? ?yan', 'alyas', 'flipsides', 'salitang ugat',
    'tutok', 'kalye', 'kumu',
  ].join('|') + ')\\b|#\\w', 'i',
);
// Never a rap battle, even when the title has "vs": beatbox battles and Sound Check videos.
const ALWAYS_EXCLUDED = /\b(beat ?box|sound[\s-]?check)/i;

// YouTube Shorts are at most 3 minutes; a full battle is always longer.
export const SHORTS_MAX_SECONDS = 180;
/** True for YouTube Shorts: 3 minutes or less, or tagged #shorts. */
export const isShort = ({ durationSeconds, title }) =>
  (durationSeconds != null && durationSeconds > 0 && durationSeconds <= SHORTS_MAX_SECONDS) || /#shorts?\b/i.test(title ?? '');

/** True for titles that are never treated as battles, approved or not. */
export const isAlwaysExcluded = (title) => ALWAYS_EXCLUDED.test(title ?? '');
const TRAILING_VENUE = /\s+(?:(?:fliptop|motus|sunugan)\b.*|sa\s+\S.*)$/i;
const VS = /\s+(?:vs\.?|versus)\s+/i;
const SIDE_SPLIT = /\s*(?:&|\/|,|\band\b|\+)\s*/i;

/** "Sur Henyo", "SurHenyo" and "sur-henyo" all become "surhenyo". */
export function normalizeAlias(name) {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function splitSide(text) {
  return text
    .split(SIDE_SPLIT)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function formatFor(sides) {
  if (sides.length > 2) return 'multi';
  const [a, b] = sides.map((s) => s.length);
  if (a !== b) return 'other';
  return a >= 1 && a <= 3 ? `${a}v${a}` : 'other';
}

function stripSuffixes(title) {
  // Cut at " | ", " // ", " • " and " @ " (an event: "A vs B @ Isabuhay 2019 Semi-Finals").
  let t = title.split(/\s+(?:\||\/\/|•)\s+|\s*@/)[0];
  // Drop trailing hashtags such as "#motus #rapbattle".
  t = t.replace(/(\s*#[\p{L}\p{N}_]+)+\s*$/u, '');
  // Drop trailing (…) or […] groups such as "(Ahon 15)" or "[Full Battle]".
  let prev;
  do {
    prev = t;
    t = t.replace(/\s*[([][^()[\]]*[)\]]\s*$/, '');
  } while (t !== prev);
  return t.trim();
}

/**
 * @param {string} title
 * @param {string|null} pattern optional regex with named groups `a` and `b`
 * @returns {{ status: 'parsed', sides: string[][], format: string } | { status: 'not_battle' } | null}
 */
export function parseTitle(title, pattern = null) {
  if (!title) return null;

  if (pattern) {
    const m = new RegExp(pattern, 'i').exec(title);
    if (!m?.groups?.a || !m?.groups?.b) return null;
    const sides = [splitSide(m.groups.a), splitSide(m.groups.b)];
    return { status: 'parsed', sides, format: formatFor(sides) };
  }

  if (ALWAYS_EXCLUDED.test(title)) return { status: 'not_battle' };

  const t = stripSuffixes(title);
  const parts = t.split(VS);
  if (parts.length < 2) {
    return NOT_BATTLE.test(title) ? { status: 'not_battle' } : null;
  }

  // First side: drop a league/event prefix like "FlipTop - " or "Motus: ".
  parts[0] = parts[0].split(/\s+-\s+|:\s+/).pop();
  // Last side: drop what follows the name, such as " - Event name", "  Sunugan sa Barracks"
  // (a double space), " sa Dream Court" (Tagalog "at <venue>") or a trailing league name.
  parts[parts.length - 1] = parts.at(-1)
    .split(/\s+-\s+/)[0]
    .split(/\s{2,}/)[0]
    .replace(TRAILING_VENUE, '')
    .trim();

  // Two sides can be teams ("A & B vs C & D"). In a multi-way battle each side is one emcee.
  const sides = parts.length === 2 ? parts.map(splitSide) : parts.map((p) => [p.trim()]);
  if (sides.some((s) => s.length === 0 || !s[0])) return null;
  return { status: 'parsed', sides, format: formatFor(sides) };
}
