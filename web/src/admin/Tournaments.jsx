import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';

const SIZES = [2, 4, 8, 16, 32];
const roundLabel = (r) => (r === 1 ? 'Final' : r === 2 ? 'Semifinals' : r === 3 ? 'Quarterfinals' : `Round of ${2 ** r}`);
const key = (r, p) => `${r}:${p}`;
const blank = (leagueId) => ({ id: null, league_id: leagueId, name: '', series: '', event: '', year: new Date().getFullYear(), size: 16, status: 'ongoing', matches: {} });

/** Puts `name` into the slot that match (r, p)'s winner moves on to, and keeps going while that slot was a winner too. */
function carryForward(matches, r, p, name) {
  if (r <= 1) return matches;
  const next = { ...matches };
  const nr = r - 1;
  const np = Math.floor(p / 2);
  const side = p % 2 === 0 ? 'side_a' : 'side_b';
  const target = { round: nr, position: np, side_a: '', side_b: '', winner: null, ...next[key(nr, np)] };
  const wasWinner = target.winner === (side === 'side_a' ? 1 : 2);
  target[side] = name;
  if (!name && wasWinner) target.winner = null;
  next[key(nr, np)] = target;
  return wasWinner ? carryForward(next, nr, np, name) : next;
}

function Editor({ initial, leagues, onSaved, onDeleted, onError, flash }) {
  const [t, setT] = useState(initial);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setT(initial); }, [initial]);
  const rounds = Math.log2(t.size);
  const set = (k, v) => setT((x) => ({ ...x, [k]: v }));

  const match = (r, p) => t.matches[key(r, p)] ?? { round: r, position: p, side_a: '', side_b: '', winner: null };
  const setSide = (r, p, side, value) => setT((x) => {
    const m = { ...match(r, p), [side]: value };
    let matches = { ...x.matches, [key(r, p)]: m };
    if (m.winner === (side === 'side_a' ? 1 : 2)) matches = carryForward(matches, r, p, value);
    return { ...x, matches };
  });
  const setWinner = (r, p, w) => setT((x) => {
    const m = { ...match(r, p) };
    m.winner = m.winner === w ? null : w;
    let matches = { ...x.matches, [key(r, p)]: m };
    matches = carryForward(matches, r, p, m.winner ? (m.winner === 1 ? m.side_a : m.side_b) : '');
    return { ...x, matches };
  });

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const body = {
        ...t,
        matches: Object.values(t.matches).filter((m) => m.round <= rounds && (m.side_a || m.side_b)),
      };
      const res = t.id
        ? await api(`/admin/tournaments/${t.id}`, { method: 'PUT', body })
        : await api('/admin/tournaments', { method: 'POST', body });
      flash(`Saved ${t.name} ${t.year}`);
      onSaved(res.id);
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!window.confirm(`Delete ${t.name} ${t.year} and its bracket? Champion entries on the league page stay.`)) return;
    try {
      await api(`/admin/tournaments/${t.id}`, { method: 'DELETE' });
      flash(`Deleted ${t.name} ${t.year}`);
      onDeleted();
    } catch (err) {
      onError(err);
    }
  }

  return (
    <form className="league-form" onSubmit={save}>
      <fieldset>
        <legend>{t.id ? 'Tournament' : 'New tournament'}</legend>
        <div className="row-t">
          <label>Name<input value={t.name} onChange={(e) => set('name', e.target.value)} placeholder="Isabuhay" /></label>
          <label>Year<input inputMode="numeric" value={t.year} onChange={(e) => set('year', e.target.value)} /></label>
          <label>League
            <select value={t.league_id} onChange={(e) => set('league_id', Number(e.target.value))}>
              {leagues.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </label>
          <label>Bracket size
            <select value={t.size} onChange={(e) => set('size', Number(e.target.value))}>
              {SIZES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
          <label>Status
            <select value={t.status} onChange={(e) => set('status', e.target.value)}>
              <option value="upcoming">Coming up</option>
              <option value="ongoing">Ongoing</option>
              <option value="finished">Finished</option>
            </select>
          </label>
        </div>
        <div className="row-te">
          <label>Champions row it belongs to <span className="hint">Must match the Tournament name on the league page, e.g. Isabuhay or Dos por Dos. Blank = same as Name.</span>
            <input value={t.series ?? ''} onChange={(e) => set('series', e.target.value)} placeholder={t.name || 'Isabuhay'} />
          </label>
          <label>Edition <span className="hint">Only if the champion entry has one, e.g. Pedestal 4.</span>
            <input value={t.event ?? ''} onChange={(e) => set('event', e.target.value)} placeholder="Optional" />
          </label>
        </div>
      </fieldset>

      <fieldset>
        <legend>Bracket <span className="hint">Type the first-round names, then click Won. The winner moves to the next round. Teams: "A &amp; B". Videos link themselves when the battle is in the archive.</span></legend>
        <div className="bracket-editor" style={{ '--rounds': rounds }}>
          {Array.from({ length: rounds }, (_, i) => rounds - i).map((r) => (
            <div key={r} className="be-round">
              <h4>{roundLabel(r)}</h4>
              <div className="be-col">
              {Array.from({ length: 2 ** (r - 1) }, (_, p) => {
                const m = match(r, p);
                return (
                  <div key={p} className="be-match">
                    {['side_a', 'side_b'].map((side, i) => (
                      <div key={side} className={`be-side${m.winner === i + 1 ? ' won' : ''}`}>
                        <input
                          value={m[side] ?? ''}
                          onChange={(e) => setSide(r, p, side, e.target.value)}
                          placeholder={r === rounds ? 'Name' : 'Winner moves here'}
                          aria-label={`${roundLabel(r)} match ${p + 1}, side ${i + 1}`}
                        />
                        <button type="button" onClick={() => setWinner(r, p, i + 1)} disabled={!m[side]} aria-pressed={m.winner === i + 1}>
                          {m.winner === i + 1 ? 'Won ✓' : 'Won'}
                        </button>
                      </div>
                    ))}
                  </div>
                );
              })}
              </div>
            </div>
          ))}
        </div>
      </fieldset>

      <div className="save-bar">
        <button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save tournament'}</button>
        {t.slug && <a className="hint" href={`/tournaments/${t.slug}`} target="_blank" rel="noreferrer">View the public page</a>}
        {t.id && <button type="button" className="danger" onClick={remove}>Delete tournament</button>}
      </div>
    </form>
  );
}

export default function Tournaments({ onAuthError }) {
  const [leagues, setLeagues] = useState([]);
  const [leagueId, setLeagueId] = useState('');
  const [list, setList] = useState([]);
  const [editing, setEditing] = useState(null);
  const [notice, setNotice] = useState(null);

  const flash = (text, kind = 'ok') => {
    setNotice({ text, kind });
    setTimeout(() => setNotice(null), 4000);
  };
  const onError = useCallback((err) => { onAuthError(err); flash(err.message, 'error'); }, [onAuthError]);

  useEffect(() => {
    api('/admin/leagues').then((ls) => {
      setLeagues(ls);
      if (ls.length) setLeagueId(String((ls.find((l) => l.slug === 'fliptop') || ls[0]).id));
    }).catch(onError);
  }, [onError]);

  const loadList = useCallback(() => {
    if (!leagueId) return;
    api(`/admin/tournaments?league=${leagueId}`).then(setList).catch(onError);
  }, [leagueId, onError]);
  useEffect(() => { loadList(); setEditing(null); }, [loadList]);

  const open = useCallback(async (id) => {
    try {
      const t = await api(`/admin/tournaments/${id}`);
      const matches = {};
      for (const m of t.matches) matches[key(m.round, m.position)] = { ...m, side_a: m.side_a ?? '', side_b: m.side_b ?? '' };
      setEditing({ ...t, series: t.series ?? '', event: t.event ?? '', matches });
    } catch (err) {
      onError(err);
    }
  }, [onError]);

  const leagueName = useMemo(() => leagues.find((l) => String(l.id) === String(leagueId))?.name, [leagues, leagueId]);

  return (
    <section>
      <div className="filters">
        <select value={leagueId} onChange={(e) => setLeagueId(e.target.value)} aria-label="League">
          {leagues.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
        <button className="primary" onClick={() => setEditing(blank(Number(leagueId)))}>New tournament</button>
        {editing && <button className="link" onClick={() => setEditing(null)}>Back to the list</button>}
      </div>
      {notice && <div className={`notice ${notice.kind}`}>{notice.text}</div>}

      {editing ? (
        <Editor
          initial={editing}
          leagues={leagues}
          flash={flash}
          onError={onError}
          onSaved={(id) => { loadList(); open(id); }}
          onDeleted={() => { setEditing(null); loadList(); }}
        />
      ) : (
        <table className="list">
          <thead><tr><th>Tournament</th><th className="num">Size</th><th>Bracket</th><th>Status</th><th /></tr></thead>
          <tbody>
            {list.map((t) => (
              <tr key={t.id}>
                <td><strong>{t.name} {t.year}</strong></td>
                <td className="num">{t.size}</td>
                <td>{t.filled === 0 ? 'Empty' : `${t.filled} of ${t.size - 1} matches filled`}</td>
                <td>{t.status === 'ongoing' ? 'Ongoing' : t.status === 'upcoming' ? 'Coming up' : 'Finished'}</td>
                <td className="actions"><button onClick={() => open(t.id)}>Edit bracket</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {!editing && list.length === 0 && <p className="empty">No tournaments for {leagueName} yet.</p>}
    </section>
  );
}
