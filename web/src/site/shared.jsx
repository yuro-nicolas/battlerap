import { useEffect, useState } from 'react';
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

/** One side of a battle: "Alpha" or "Alpha & Bravo", each name linking to its profile. */
export function SideNames({ members, linked = true }) {
  return members.map((m, i) => (
    <span key={m.slug}>
      {i > 0 && <span className="amp"> &amp; </span>}
      {linked ? <Link to={`/emcees/${m.slug}`}>{m.name}</Link> : m.name}
    </span>
  ));
}

/** The giant matchup: side A in magenta, side B in cyan, stacked. */
export function BigMatchup({ battle, linked = true, as: Tag = 'h1' }) {
  const two = battle.sides.length === 2;
  return (
    <Tag className={two ? 'bigmatch' : 'bigmatch multi'}>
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

/** A row in a battle list. `focus` is an emcee slug whose side should read "vs …". */
export function BattleRow({ battle, focus, showLeague = true }) {
  let body;
  if (focus) {
    const mine = battle.sides.find((s) => s.members.some((m) => m.slug === focus));
    const mates = mine ? mine.members.filter((m) => m.slug !== focus) : [];
    const others = battle.sides.filter((s) => s !== mine);
    body = (
      <>
        {mates.length > 0 && <span className="with">with <SideNames members={mates} /> </span>}
        <span className="vs">vs </span>
        {others.map((s, i) => (
          <span key={s.side}>{i > 0 && <span className="vs"> vs </span>}<SideNames members={s.members} /></span>
        ))}
      </>
    );
  } else {
    body = battle.sides.map((s, i) => (
      <span key={s.side}>{i > 0 && <span className="vs"> vs </span>}<SideNames members={s.members} /></span>
    ));
  }
  return (
    <li className="brow">
      <Link to={`/battles/${battle.id}`} className="brow-date">{fmtDate(battle.battle_date)}</Link>
      <span className="brow-names">{body}</span>
      {showLeague && battle.league && <Link to={`/leagues/${battle.league_slug}`} className="brow-league">{battle.league}</Link>}
      <Link to={`/battles/${battle.id}`} className="brow-watch" aria-label="Watch this battle">Watch</Link>
    </li>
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

export function Status({ state, notFound = 'Not found.' }) {
  if (state.loading && !state.data) return <p className="status">Loading…</p>;
  if (state.error?.status === 404) return <p className="status">{notFound}</p>;
  if (state.error) return <p className="status">Couldn't load this page. Check your connection and refresh.</p>;
  return null;
}
