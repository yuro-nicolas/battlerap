import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

export function useApi(path) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  useEffect(() => {
    if (!path) return undefined;
    let live = true;
    setState((s) => ({ ...s, loading: true }));
    fetch(`/api/public${path}`)
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw Object.assign(new Error(body.error || 'Something went wrong'), { status: res.status });
        return body;
      })
      .then((data) => live && setState({ data, error: null, loading: false }))
      .catch((error) => live && setState({ data: null, error, loading: false }));
    return () => { live = false; };
  }, [path]);
  return state;
}

export function useTitle(title) {
  useEffect(() => {
    document.title = title ? `${title} | Battlerap` : 'Battlerap: Philippine battle rap archive';
  }, [title]);
}

export const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'Asia/Manila' }) : '');
export const year = (d) => (d ? new Date(d).toLocaleDateString('en-PH', { year: 'numeric', timeZone: 'Asia/Manila' }) : '');
export const n = (x) => Number(x ?? 0).toLocaleString('en-PH');
/** 1234567 → "1.2M" */
export const compact = (x) => new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(Number(x ?? 0));
export const matchupText = (battle) => battle.sides.map((s) => s.members.map((m) => m.name).join(' & ')).join(' vs ');

/** YouTube thumbnail with a typographic fallback when there's no image. */
export function Thumb({ videoId, src, label, size = 'hq', className = '' }) {
  const candidates = [
    size === 'max' && videoId && `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`,
    src,
    videoId && `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
  ].filter(Boolean);
  const [i, setI] = useState(0);
  useEffect(() => { setI(0); }, [videoId, src]);
  if (i >= candidates.length) {
    return <span className={`thumb thumb-empty ${className}`} aria-hidden="true"><span>{label}</span></span>;
  }
  return (
    <img
      className={`thumb ${className}`}
      src={candidates[i]}
      alt=""
      loading="lazy"
      decoding="async"
      onError={() => setI(i + 1)}
      onLoad={(e) => {
        // YouTube serves a 120px grey placeholder instead of a 404 for missing maxres images.
        if (e.currentTarget.naturalWidth <= 120) setI(i + 1);
      }}
    />
  );
}

/** One side of a battle: "Alpha" or "Alpha & Bravo". */
export function SideNames({ members, linked = true }) {
  return members.map((m, i) => (
    <span key={m.slug}>
      {i > 0 && <span className="amp"> &amp; </span>}
      {linked ? <Link to={`/emcees/${m.slug}`}>{m.name}</Link> : m.name}
    </span>
  ));
}

/** The giant matchup: side A in magenta, side B in cyan, stacked. */
export function BigMatchup({ battle, linked = true, as: Tag = 'h1', size = 'xl' }) {
  const two = battle.sides.length === 2;
  return (
    <Tag className={`bigmatch size-${size}${two ? '' : ' multi'}`}>
      {battle.sides.map((s, i) => (
        <span key={s.side} className="bigmatch-row">
          {i > 0 && <span className="bigmatch-vs">vs</span>}
          <span className={two ? `bigmatch-name side-${i === 0 ? 'a' : 'b'}` : 'bigmatch-name'}>
            <SideNames members={s.members} linked={linked} />
          </span>
        </span>
      ))}
    </Tag>
  );
}

/** Thumbnail card for a battle. `focus` (an emcee slug) turns the title into "vs Opponent". */
export function BattleCard({ battle, focus, showLeague = true, note = null }) {
  let title;
  if (focus) {
    const mine = battle.sides.find((s) => s.members.some((m) => m.slug === focus));
    const others = battle.sides.filter((s) => s !== mine);
    title = <><span className="vs">vs </span>{others.map((s) => s.members.map((m) => m.name).join(' & ')).join(', ')}</>;
  } else {
    title = battle.sides.map((s, i) => (
      <span key={s.side}>{i > 0 && <span className="vs"> vs </span>}{s.members.map((m) => m.name).join(' & ')}</span>
    ));
  }
  return (
    <Link to={`/battles/${battle.id}`} className="card">
      <span className="card-media">
        <Thumb videoId={battle.youtube_video_id} src={battle.thumbnail_url} label={matchupText(battle)} />
        {battle.format !== '1v1' && <span className="badge">{battle.format === 'multi' ? `${battle.sides.length}-way` : battle.format}</span>}
        {focus && battle.result && (
          <span className={`result-mark ${battle.result === 'W' ? 'win' : 'loss'}`} title={battle.result === 'W' ? 'Won' : 'Lost'}>{battle.result}</span>
        )}
      </span>
      <span className="card-title">{title}</span>
      <span className="card-meta">
        {note ? <span className="card-note">{note}</span> : showLeague && battle.league && <span>{battle.league}</span>}
        <span>{fmtDate(battle.battle_date)}</span>
      </span>
    </Link>
  );
}

/** Card for an emcee, using their latest battle's thumbnail. */
export function EmceeCard({ emcee, rank, emphasis = 'battles' }) {
  const battles = <span>{n(emcee.battles)} {emcee.battles === 1 ? 'battle' : 'battles'}</span>;
  const views = emcee.views != null && <span>{compact(emcee.views)} views</span>;
  return (
    <Link to={`/emcees/${emcee.slug}`} className={rank ? 'ecard ranked' : 'ecard'}>
      {rank && <span className="rank" aria-label={`Rank ${rank}`}>{rank}</span>}
      <span className="ecard-media">
        {emcee.photo_url
          ? <img className="thumb photo" src={emcee.photo_url} alt="" loading="lazy" decoding="async" />
          : <Thumb videoId={emcee.cover?.youtube_video_id} src={emcee.cover?.thumbnail_url} label={emcee.name} />}
        <span className="ecard-name">{emcee.name}</span>
      </span>
      <span className="card-meta">
        {emphasis === 'views' ? <>{views && <strong>{views}</strong>}{battles}</> : <>{battles}{views}</>}
      </span>
    </Link>
  );
}

/** A horizontal, swipeable row with arrow buttons on wide screens. */
export function Rail({ title, to, linkLabel = 'See all', icon = null, className = '', children }) {
  const track = useRef(null);
  const [edges, setEdges] = useState({ start: true, end: false });
  const update = () => {
    const el = track.current;
    if (!el) return;
    setEdges({ start: el.scrollLeft < 8, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 8 });
  };
  useEffect(() => {
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  const move = (dir) => {
    const el = track.current;
    el.scrollBy({ left: dir * el.clientWidth * 0.9, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  };
  return (
    <section className={`rail ${className}`}>
      <div className="rail-head">
        <h2 className="section-title">{icon}{title}</h2>
        {to && <Link to={to} className="rail-link">{linkLabel}</Link>}
        <span className="rail-arrows">
          <button type="button" onClick={() => move(-1)} disabled={edges.start} aria-label={`Scroll ${title} left`}>‹</button>
          <button type="button" onClick={() => move(1)} disabled={edges.end} aria-label={`Scroll ${title} right`}>›</button>
        </span>
      </div>
      <div className="rail-track" ref={track} onScroll={update}>{children}</div>
    </section>
  );
}

export function Pager({ page, total, pageSize, onPage }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  return (
    <nav className="pager" aria-label="Pages">
      <button disabled={page <= 1} onClick={() => onPage(page - 1)}>Newer</button>
      <span>Page {page} of {n(pages)}</span>
      <button disabled={page >= pages} onClick={() => onPage(page + 1)}>Older</button>
    </nav>
  );
}

export function Chips({ value, options, onChange, label }) {
  return (
    <div className="chips" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" className={value === o.value ? 'chip on' : 'chip'} aria-pressed={value === o.value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Status({ state, notFound = 'Not found.' }) {
  if (state.loading && !state.data) return <p className="status">Loading…</p>;
  if (state.error?.status === 404) return <p className="status">{notFound}</p>;
  if (state.error) return <p className="status">Couldn't load this page. Check your connection and refresh.</p>;
  return null;
}
