import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { HEIGHT, OUTLINE, WIDTH, project } from './phMap.js';
import { Thumb, n } from './shared.jsx';

// Box of a latitude/longitude range, in map units.
const box = (lat1, lat2, lng1, lng2) => {
  const [x1, y1] = project(lat2, lng1);
  const [x2, y2] = project(lat1, lng2);
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
};
const VIEWS = [
  ['all', 'Philippines', { x: 0, y: 0, w: WIDTH, h: HEIGHT }],
  ['luzon', 'Luzon', box(12.3, 18.9, 119.4, 124.6)],
  ['central', 'Central Luzon & Manila', box(13.9, 16.0, 119.8, 121.9)],
  ['visayas', 'Visayas', box(9.0, 12.9, 121.5, 126.0)],
  ['mindanao', 'Mindanao', box(5.3, 10.1, 121.6, 126.8)],
];
const FULL = VIEWS[0][2];

const VISAYAS = /aklan|antique|capiz|guimaras|iloilo|negros|bohol|cebu|siquijor|biliran|leyte|samar/i;
const MINDANAO = /zamboanga|bukidnon|camiguin|lanao|misamis|davao|cotabato|sarangani|sultan kudarat|agusan|dinagat|surigao|basilan|maguindanao|sulu|tawi/i;
const groupOf = (l) => (MINDANAO.test(l.region ?? '') || (l.lat < 9.9 && l.lng > 121.9 && !VISAYAS.test(l.region ?? '')) ? 'Mindanao'
  : VISAYAS.test(l.region ?? '') ? 'Visayas' : 'Luzon');

const clampView = (v) => {
  const w = Math.min(Math.max(v.w, FULL.w / 14), FULL.w * 1.15);
  const h = (v.h / v.w) * w;
  const cx = Math.min(Math.max(v.x + v.w / 2, 0), FULL.w);
  const cy = Math.min(Math.max(v.y + v.h / 2, 0), FULL.h);
  return { x: cx - w / 2, y: cy - h / 2, w, h };
};
const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export default function LeagueMap({ leagues }) {
  const placed = leagues.filter((l) => l.lat != null && l.lng != null);
  // One pin per town; several leagues in a town share it.
  const spots = useMemo(() => {
    const map = new Map();
    for (const l of placed) {
      const k = `${l.lat.toFixed(3)},${l.lng.toFixed(3)}`;
      if (!map.has(k)) {
        const [x, y] = project(l.lat, l.lng);
        map.set(k, { key: k, x, y, lat: l.lat, lng: l.lng, town: l.city, province: l.region, leagues: [] });
      }
      map.get(k).leagues.push(l);
    }
    return [...map.values()].sort((a, b) => a.y - b.y);
  }, [placed.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const [view, setView] = useState(FULL);
  const [preset, setPreset] = useState('all');
  const [picked, setPicked] = useState(null);
  const [hover, setHover] = useState(null);
  const [unit, setUnit] = useState(1); // map units per screen pixel
  const svg = useRef(null);
  const anim = useRef(0);
  const drag = useRef(null);

  // Keep pins and labels the same size on screen at any zoom.
  useEffect(() => {
    const el = svg.current;
    if (!el) return undefined;
    const measure = () => {
      const r = el.getBoundingClientRect();
      if (r.width) setUnit(Math.max(view.w / r.width, view.h / r.height));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [view]);

  const animateTo = (target) => {
    cancelAnimationFrame(anim.current);
    const to = clampView(target);
    if (reduceMotion()) { setView(to); return; }
    const from = view;
    const start = performance.now();
    const step = (t) => {
      const k = Math.min(1, (t - start) / 450);
      const e = 1 - (1 - k) ** 3;
      setView({ x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, w: from.w + (to.w - from.w) * e, h: from.h + (to.h - from.h) * e });
      if (k < 1) anim.current = requestAnimationFrame(step);
    };
    anim.current = requestAnimationFrame(step);
  };

  const zoomBy = (factor, cx = view.x + view.w / 2, cy = view.y + view.h / 2) => {
    setPreset(null);
    const w = view.w * factor;
    const h = view.h * factor;
    animateTo({ x: cx - (cx - view.x) * factor, y: cy - (cy - view.y) * factor, w, h });
  };

  const pick = (spot, zoom = true) => {
    setPicked(spot.key);
    if (zoom && view.w > FULL.w / 3) {
      setPreset(null);
      const w = FULL.w / 4;
      animateTo({ x: spot.x - w / 2, y: spot.y - (w * 1.2) / 2, w, h: w * 1.2 });
    }
  };

  const toMap = (clientX, clientY) => {
    const r = svg.current.getBoundingClientRect();
    const u = Math.max(view.w / r.width, view.h / r.height);
    // preserveAspectRatio "meet" centers the drawing; undo that offset.
    const ox = (r.width * u - view.w) / 2;
    const oy = (r.height * u - view.h) / 2;
    return [view.x - ox + (clientX - r.left) * u, view.y - oy + (clientY - r.top) * u];
  };

  // Drag to pan, two fingers to pinch.
  const pointers = useRef(new Map());
  const onPointerDown = (e) => {
    if (e.target.closest('.pin')) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    e.currentTarget.setPointerCapture(e.pointerId);
    cancelAnimationFrame(anim.current);
    drag.current = { view, start: [...pointers.current.values()].map((p) => ({ ...p })), moved: false };
  };
  const onPointerMove = (e) => {
    if (!drag.current || !pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pts = [...pointers.current.values()];
    const d = drag.current;
    const r = svg.current.getBoundingClientRect();
    const u = Math.max(d.view.w / r.width, d.view.h / r.height);
    if (pts.length >= 2 && d.start.length >= 2) {
      const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
      const factor = dist(d.start[0], d.start[1]) / Math.max(1, dist(pts[0], pts[1]));
      const mid = { x: (d.start[0].x + d.start[1].x) / 2, y: (d.start[0].y + d.start[1].y) / 2 };
      const [cx, cy] = [d.view.x + (mid.x - r.left) * u, d.view.y + (mid.y - r.top) * u];
      setView(clampView({ x: cx - (cx - d.view.x) * factor, y: cy - (cy - d.view.y) * factor, w: d.view.w * factor, h: d.view.h * factor }));
    } else {
      const dx = (pts[0].x - d.start[0].x) * u;
      const dy = (pts[0].y - d.start[0].y) * u;
      if (Math.abs(dx) + Math.abs(dy) > 2 * u) d.moved = true;
      setView(clampView({ ...d.view, x: d.view.x - dx, y: d.view.y - dy }));
    }
    setPreset(null);
  };
  const onPointerUp = (e) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size === 0) drag.current = null;
    else drag.current = { view, start: [...pointers.current.values()].map((p) => ({ ...p })), moved: true };
  };

  const zoomed = view.w < FULL.w * 0.9;
  const r = 7 * unit;
  // Label every pin that has room, biggest towns first, skipping labels that would overlap.
  const labelled = useMemo(() => {
    const taken = [];
    const keep = new Set();
    const order = [...spots].sort((a, b) => (b.key === picked) - (a.key === picked) || b.leagues.length - a.leagues.length);
    for (const s of order) {
      const text = s.leagues.length > 1 ? s.town : s.leagues[0].name;
      const box = { x1: s.x - r, y1: s.y - 9 * unit, x2: s.x + r * 1.9 + text.length * 7.2 * unit, y2: s.y + 9 * unit };
      if (taken.some((t) => box.x1 < t.x2 && box.x2 > t.x1 && box.y1 < t.y2 && box.y2 > t.y1)) continue;
      taken.push(box);
      keep.add(s.key);
    }
    return keep;
  }, [spots, unit, picked, r]);
  const active = spots.find((s) => s.key === picked);
  const focus = hover ?? picked;
  const groups = ['Luzon', 'Visayas', 'Mindanao']
    .map((g) => ({ name: g, spots: spots.filter((s) => groupOf(s.leagues[0]) === g) }))
    .filter((g) => g.spots.length);

  return (
    <section className="lmap" aria-label="Map of the leagues">
      <div className="lmap-stage">
        <div className="lmap-views" role="group" aria-label="Zoom to">
          {VIEWS.map(([key, label, v]) => (
            <button key={key} type="button" className={preset === key ? 'on' : ''} aria-pressed={preset === key}
              onClick={() => { setPreset(key); animateTo(v); }}>
              {label}
            </button>
          ))}
        </div>
        <svg
          ref={svg}
          className={`lmap-svg${zoomed ? ' zoomed' : ''}`}
          viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
          preserveAspectRatio="xMidYMid meet"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onDoubleClick={(e) => { const [cx, cy] = toMap(e.clientX, e.clientY); zoomBy(0.5, cx, cy); }}
          onClick={(e) => { if (!e.target.closest('.pin') && !drag.current?.moved) setPicked(null); }}
          role="img"
          aria-label={`Map of the Philippines with ${spots.length} league ${spots.length === 1 ? 'hometown' : 'hometowns'}`}
        >
          <defs>
            <pattern id="lmap-dots" width={14 * unit} height={14 * unit} patternUnits="userSpaceOnUse">
              <circle cx={unit} cy={unit} r={unit} fill="#1c1c1c" />
            </pattern>
          </defs>
          <rect x={-WIDTH} y={-HEIGHT} width={WIDTH * 3} height={HEIGHT * 3} fill="url(#lmap-dots)" />
          <path d={OUTLINE} className="lmap-land" strokeWidth={0.9 * unit} />
          {spots.map((s) => {
            const on = focus === s.key;
            const count = s.leagues.length;
            const showLabel = on || picked === s.key || labelled.has(s.key);
            return (
              <g
                key={s.key}
                className={`pin${on ? ' on' : ''}${picked === s.key ? ' picked' : ''}`}
                transform={`translate(${s.x} ${s.y})`}
                tabIndex={0}
                role="button"
                aria-label={`${s.town}: ${s.leagues.map((l) => l.name).join(', ')}`}
                onClick={() => pick(s)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(s); } }}
                onPointerEnter={() => setHover(s.key)}
                onPointerLeave={() => setHover(null)}
                onFocus={() => setHover(s.key)}
                onBlur={() => setHover(null)}
              >
                <circle className="pin-pulse" r={r * 2.2} />
                <circle className="pin-dot" r={count > 1 ? r * 1.25 : r} strokeWidth={2 * unit} />
                {count > 1 && <text className="pin-count" fontSize={10 * unit} dy={3.5 * unit}>{count}</text>}
                {showLabel && (
                  <text className="pin-label" x={r * 1.9} dy={4.5 * unit} fontSize={13 * unit} strokeWidth={3.5 * unit}>
                    {count > 1 ? s.town : s.leagues[0].name}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
        <div className="lmap-zoom">
          <button type="button" onClick={() => zoomBy(0.6)} aria-label="Zoom in">+</button>
          <button type="button" onClick={() => zoomBy(1 / 0.6)} aria-label="Zoom out" disabled={!zoomed}>−</button>
        </div>
        {!zoomed && spots.length > 0 && <p className="lmap-tip">Drag, pinch or double-click to zoom. Tap a pin.</p>}
      </div>

      <aside className="lmap-panel">
        {active ? (
          <div className="lmap-place">
            <button type="button" className="lmap-back" onClick={() => setPicked(null)}>All leagues</button>
            <h2 className="lmap-town">{active.town}</h2>
            {active.province && <p className="lmap-province">{active.province}</p>}
            <ul className="lmap-leagues">
              {active.leagues.map((l) => (
                <li key={l.slug}>
                  <Link to={`/leagues/${l.slug}`} className="lmap-league">
                    <span className="lmap-thumb"><Thumb videoId={l.cover_video} label="" /></span>
                    <span>
                      <strong>{l.name}</strong>
                      <span>{n(l.battles)} battles{l.founded_year ? `, since ${l.founded_year}` : ''}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <div>
            {spots.length === 0 && <p className="status">No league has a hometown yet. Set them in the admin, under Leagues.</p>}
            {groups.map((g) => (
              <div key={g.name} className="lmap-group">
                <h2>{g.name}</h2>
                <ul>
                  {g.spots.flatMap((s) => s.leagues.map((l) => (
                    <li key={l.slug}>
                      <button type="button" className={focus === s.key ? 'on' : ''}
                        onClick={() => pick(s)} onPointerEnter={() => setHover(s.key)} onPointerLeave={() => setHover(null)}
                        onFocus={() => setHover(s.key)} onBlur={() => setHover(null)}>
                        <strong>{l.name}</strong>
                        <span>{[s.town, s.province].filter(Boolean).join(', ')}</span>
                      </button>
                    </li>
                  )))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </aside>
    </section>
  );
}
