import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { HEIGHT, OUTLINE, WIDTH, project } from './phMap.js';
import { Thumb, n } from './shared.jsx';

// Box of a latitude/longitude range, in map units.
const box = (lat1, lat2, lng1, lng2) => {
  const [x1, y1] = project(lat2, lng1);
  const [x2, y2] = project(lat1, lng2);
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
};
const FULL = { x: 0, y: 0, w: WIDTH, h: HEIGHT };
const VIEWS = [
  ['all', 'Philippines', FULL],
  ['luzon', 'Luzon', box(12.3, 18.9, 119.4, 124.6)],
  ['central', 'Central Luzon & Manila', box(13.9, 16.0, 119.8, 121.9)],
  ['visayas', 'Visayas', box(9.0, 12.9, 121.5, 126.0)],
  ['mindanao', 'Mindanao', box(5.3, 10.1, 121.6, 126.8)],
];

const VISAYAS = /aklan|antique|capiz|guimaras|iloilo|negros|bohol|cebu|siquijor|biliran|leyte|samar/i;
const MINDANAO = /zamboanga|bukidnon|camiguin|lanao|misamis|davao|cotabato|sarangani|sultan kudarat|agusan|dinagat|surigao|basilan|maguindanao|sulu|tawi/i;
const groupOf = (l) => (MINDANAO.test(l.region ?? '') || (l.lat < 9.9 && l.lng > 121.9 && !VISAYAS.test(l.region ?? '')) ? 'Mindanao'
  : VISAYAS.test(l.region ?? '') ? 'Visayas' : 'Luzon');

const MIN_SPAN = FULL.h / 16; // closest zoom
const MAX_SPAN = FULL.h * 1.1;

/**
 * A view is a center and a span (map units shown across the shorter screen side), so zooming
 * can ease in log space and feel even at every level.
 */
const viewOf = (b) => ({ cx: b.x + b.w / 2, cy: b.y + b.h / 2, b });
const clamp = (v) => ({
  cx: Math.min(Math.max(v.cx, 0), FULL.w),
  cy: Math.min(Math.max(v.cy, 0), FULL.h),
  s: Math.min(Math.max(v.s, MIN_SPAN), MAX_SPAN),
});

// The land never changes, so it never re-renders.
const Land = memo(function Land({ svgRef }) {
  return (
    <svg ref={svgRef} className="lmap-svg" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      <path d={OUTLINE} className="lmap-land" vectorEffect="non-scaling-stroke" />
    </svg>
  );
});

export default function LeagueMap({ leagues }) {
  const spots = useMemo(() => {
    const map = new Map();
    for (const l of leagues.filter((x) => x.lat != null && x.lng != null)) {
      const k = `${l.lat.toFixed(3)},${l.lng.toFixed(3)}`;
      if (!map.has(k)) {
        const [x, y] = project(l.lat, l.lng);
        map.set(k, { key: k, x, y, town: l.city, province: l.region, leagues: [] });
      }
      map.get(k).leagues.push(l);
    }
    return [...map.values()].sort((a, b) => a.y - b.y);
  }, [leagues]);

  const stage = useRef(null);
  const svg = useRef(null);
  const pinEls = useRef(new Map());
  const size = useRef({ w: 1, h: 1 });
  const cur = useRef(null); // { cx, cy, s } shown now
  const tgt = useRef(null); // where it's heading
  const raf = useRef(0);
  const last = useRef(0);
  const [settled, setSettled] = useState(0); // bumps when motion stops, to refresh labels and buttons
  const [preset, setPreset] = useState('all');
  const [picked, setPicked] = useState(null);
  const [hover, setHover] = useState(null);

  // Span that fits a box on the current screen.
  const spanFor = useCallback((b) => {
    const { w, h } = size.current;
    const short = Math.min(w, h);
    return Math.max(b.w * (short / w), b.h * (short / h));
  }, []);

  // Map units per screen pixel, and the screen position of a map point.
  const geometry = (v) => {
    const { w, h } = size.current;
    const u = v.s / Math.min(w, h);
    return { u, x0: v.cx - (w / 2) * u, y0: v.cy - (h / 2) * u };
  };

  const paint = useCallback(() => {
    const v = cur.current;
    if (!v || !svg.current) return;
    const { w, h } = size.current;
    const { u, x0, y0 } = geometry(v);
    svg.current.setAttribute('viewBox', `${x0} ${y0} ${w * u} ${h * u}`);
    for (const s of spots) {
      const el = pinEls.current.get(s.key);
      if (el) el.style.transform = `translate3d(${(s.x - x0) / u}px, ${(s.y - y0) / u}px, 0)`;
    }
  }, [spots]); // eslint-disable-line react-hooks/exhaustive-deps

  // One loop eases the view toward its target; drags, wheel, pinch and buttons only move the target.
  const tick = useCallback((now) => {
    const dt = Math.min(64, now - (last.current || now));
    last.current = now;
    const c = cur.current;
    const t = tgt.current;
    const k = 1 - Math.exp(-dt / 110);
    const ls = Math.log(c.s) + (Math.log(t.s) - Math.log(c.s)) * k;
    cur.current = { cx: c.cx + (t.cx - c.cx) * k, cy: c.cy + (t.cy - c.cy) * k, s: Math.exp(ls) };
    paint();
    const u = geometry(cur.current).u;
    const done = Math.abs(t.cx - cur.current.cx) < u * 0.3 && Math.abs(t.cy - cur.current.cy) < u * 0.3 && Math.abs(Math.log(t.s / cur.current.s)) < 0.002;
    if (done) {
      cur.current = { ...t };
      paint();
      raf.current = 0;
      last.current = 0;
      setSettled((x) => x + 1);
    } else {
      raf.current = requestAnimationFrame(tick);
    }
  }, [paint]); // eslint-disable-line react-hooks/exhaustive-deps

  const reduce = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const go = useCallback((target, instant = false) => {
    tgt.current = clamp(target);
    if (instant || reduce()) {
      cancelAnimationFrame(raf.current);
      raf.current = 0;
      cur.current = { ...tgt.current };
      paint();
      setSettled((x) => x + 1);
      return;
    }
    if (!raf.current) raf.current = requestAnimationFrame(tick);
  }, [paint, tick]);

  // Size the stage and start on the whole country.
  useEffect(() => {
    const el = stage.current;
    const measure = () => {
      const r = el.getBoundingClientRect();
      if (!r.width) return;
      size.current = { w: r.width, h: r.height };
      if (!cur.current) {
        const v = { ...viewOf(FULL), s: spanFor(FULL) };
        cur.current = v;
        tgt.current = v;
      }
      paint();
      setSettled((x) => x + 1);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => { ro.disconnect(); cancelAnimationFrame(raf.current); };
  }, [paint, spanFor]);

  const toMap = (clientX, clientY, v = cur.current) => {
    const r = stage.current.getBoundingClientRect();
    const { u, x0, y0 } = geometry(v);
    return [x0 + (clientX - r.left) * u, y0 + (clientY - r.top) * u];
  };
  // Zoom by a factor around a map point, keeping that point under the cursor.
  const zoomAt = (factor, px, py, from = tgt.current) => {
    const s = Math.min(Math.max(from.s * factor, MIN_SPAN), MAX_SPAN);
    const f = s / from.s;
    go({ cx: px - (px - from.cx) * f, cy: py - (py - from.cy) * f, s });
  };

  // Mouse wheel and trackpad zoom. Needs a non-passive listener to keep the page from scrolling.
  useEffect(() => {
    const el = stage.current;
    const onWheel = (e) => {
      if (!tgt.current) return;
      e.preventDefault();
      const lines = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? size.current.h : 1;
      const dy = Math.max(-120, Math.min(120, e.deltaY * lines));
      const factor = Math.exp(dy * (e.ctrlKey ? 0.01 : 0.0022)); // ctrlKey = trackpad pinch
      const [px, py] = toMap(e.clientX, e.clientY, tgt.current);
      setPreset(null);
      zoomAt(factor, px, py);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }); // re-binds each render so it sees the latest helpers

  // Drag to pan (with a little momentum), two fingers to pinch.
  const pointers = useRef(new Map());
  const gesture = useRef(null);
  const startGesture = () => {
    const pts = [...pointers.current.values()];
    gesture.current = {
      view: { ...cur.current },
      pts: pts.map((p) => ({ ...p })),
      moved: gesture.current?.moved ?? false, // stays true when a pinch drops to one finger
      trail: [{ t: performance.now(), x: pts[0].x, y: pts[0].y }],
    };
  };
  const onPointerDown = (e) => {
    if (e.target.closest('.pin, .lmap-views, .lmap-zoom')) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    e.currentTarget.setPointerCapture(e.pointerId);
    cancelAnimationFrame(raf.current);
    raf.current = 0;
    tgt.current = { ...cur.current };
    gesture.current = null;
    startGesture();
  };
  const onPointerMove = (e) => {
    const g = gesture.current;
    if (!g || !pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pts = [...pointers.current.values()];
    const { u } = geometry(g.view);
    let next;
    if (pts.length >= 2 && g.pts.length >= 2) {
      const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
      const f = dist(g.pts[0], g.pts[1]) / Math.max(1, dist(pts[0], pts[1]));
      const m0 = { x: (g.pts[0].x + g.pts[1].x) / 2, y: (g.pts[0].y + g.pts[1].y) / 2 };
      const m1 = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      const [px, py] = toMap(m0.x, m0.y, g.view);
      const s = Math.min(Math.max(g.view.s * f, MIN_SPAN), MAX_SPAN);
      const ff = s / g.view.s;
      const u1 = u * ff;
      next = { cx: px - (px - g.view.cx) * ff - (m1.x - m0.x) * u1, cy: py - (py - g.view.cy) * ff - (m1.y - m0.y) * u1, s };
      g.moved = true;
    } else {
      const dx = pts[0].x - g.pts[0].x;
      const dy = pts[0].y - g.pts[0].y;
      if (Math.abs(dx) + Math.abs(dy) > 3) g.moved = true;
      next = { ...g.view, cx: g.view.cx - dx * u, cy: g.view.cy - dy * u };
      g.trail.push({ t: performance.now(), x: pts[0].x, y: pts[0].y });
      if (g.trail.length > 6) g.trail.shift();
    }
    cur.current = clamp(next);
    tgt.current = { ...cur.current };
    paint();
    if (g.moved) setPreset(null);
  };
  const onPointerUp = (e) => {
    if (!pointers.current.has(e.pointerId)) return; // a press that started on a button or pin
    const g = gesture.current;
    const single = pointers.current.size === 1;
    pointers.current.delete(e.pointerId);
    if (pointers.current.size > 0) { startGesture(); return; }
    if (!g?.trail) return;
    // Momentum: keep gliding the way the finger was moving.
    const first = g.trail[0];
    const lastP = g.trail.at(-1);
    const dt = lastP.t - first.t;
    if (single && g.moved && dt > 0 && performance.now() - lastP.t < 80) {
      const { u } = geometry(cur.current);
      const vx = (lastP.x - first.x) / dt;
      const vy = (lastP.y - first.y) / dt;
      go({ ...cur.current, cx: cur.current.cx - vx * 220 * u, cy: cur.current.cy - vy * 220 * u });
    } else {
      setSettled((x) => x + 1);
    }
    if (!g.moved && !e.target.closest('.pin')) setPicked(null);
    gesture.current = null;
  };

  const zoomStep = (factor) => {
    setPreset(null);
    zoomAt(factor, tgt.current.cx, tgt.current.cy);
  };
  const showPreset = (key, b) => {
    setPreset(key);
    go({ ...viewOf(b), s: spanFor(b) * 1.04 });
  };
  const pick = (spot) => {
    setPicked(spot.key);
    const s = Math.min(tgt.current.s, FULL.h / 4);
    go({ cx: spot.x, cy: spot.y, s });
    setPreset(null);
  };

  // Labels: every pin that has room, biggest towns first, never overlapping. Worked out when motion stops.
  const labelled = useMemo(() => {
    const keep = new Set();
    if (!cur.current) return keep;
    const { u, x0, y0 } = geometry(cur.current);
    const taken = [];
    const order = [...spots].sort((a, b) => (b.key === picked) - (a.key === picked) || b.leagues.length - a.leagues.length);
    for (const s of order) {
      const text = s.leagues.length > 1 ? s.town : s.leagues[0].name;
      const sx = (s.x - x0) / u;
      const sy = (s.y - y0) / u;
      const b = { x1: sx - 9, y1: sy - 10, x2: sx + 16 + text.length * 7.6, y2: sy + 10 };
      if (taken.some((t) => b.x1 < t.x2 && b.x2 > t.x1 && b.y1 < t.y2 && b.y2 > t.y1)) continue;
      taken.push(b);
      keep.add(s.key);
    }
    return keep;
  }, [spots, picked, settled]); // eslint-disable-line react-hooks/exhaustive-deps

  const atFull = !cur.current || cur.current.s >= spanFor(FULL) * 0.95;
  const atMax = cur.current && cur.current.s <= MIN_SPAN * 1.01;
  const active = spots.find((s) => s.key === picked);
  const focus = hover ?? picked;
  const groups = ['Luzon', 'Visayas', 'Mindanao']
    .map((g) => ({ name: g, spots: spots.filter((s) => groupOf(s.leagues[0]) === g) }))
    .filter((g) => g.spots.length);

  return (
    <section className="lmap" aria-label="Map of the leagues">
      <div
        ref={stage}
        className={`lmap-stage${atFull ? '' : ' zoomed'}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={(e) => {
          if (e.target.closest('.pin, .lmap-views, .lmap-zoom')) return;
          const [px, py] = toMap(e.clientX, e.clientY);
          setPreset(null);
          zoomAt(0.5, px, py);
        }}
      >
        <Land svgRef={svg} />
        <div className="lmap-pins">
          {spots.map((s) => {
            const count = s.leagues.length;
            const on = focus === s.key;
            return (
              <button
                key={s.key}
                type="button"
                ref={(el) => { if (el) { pinEls.current.set(s.key, el); paint(); } else pinEls.current.delete(s.key); }}
                className={`pin${on ? ' on' : ''}${picked === s.key ? ' picked' : ''}${count > 1 ? ' many' : ''}`}
                aria-label={`${s.town}: ${s.leagues.map((l) => l.name).join(', ')}`}
                onClick={() => pick(s)}
                onPointerEnter={() => setHover(s.key)}
                onPointerLeave={() => setHover(null)}
                onFocus={() => setHover(s.key)}
                onBlur={() => setHover(null)}
              >
                <span className="pin-dot">{count > 1 && count}</span>
                {(on || labelled.has(s.key)) && <span className="pin-label">{count > 1 ? s.town : s.leagues[0].name}</span>}
              </button>
            );
          })}
        </div>
        <div className="lmap-views" role="group" aria-label="Zoom to">
          {VIEWS.map(([key, label, b]) => (
            <button key={key} type="button" className={preset === key ? 'on' : ''} aria-pressed={preset === key} onClick={() => showPreset(key, b)}>
              {label}
            </button>
          ))}
        </div>
        <div className="lmap-zoom">
          <button type="button" onClick={() => zoomStep(0.55)} aria-label="Zoom in" disabled={atMax}>+</button>
          <button type="button" onClick={() => zoomStep(1 / 0.55)} aria-label="Zoom out" disabled={atFull}>−</button>
        </div>
        {atFull && spots.length > 0 && <p className="lmap-tip">Scroll or pinch to zoom, drag to move. Tap a pin.</p>}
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
