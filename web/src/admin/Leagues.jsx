import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';

const blankPerson = { name: '', role: '', photo_url: '' };
const blankChampion = { year: '', champion_name: '', runner_up_name: '' };

export default function Leagues({ onAuthError }) {
  const [leagues, setLeagues] = useState([]);
  const [leagueId, setLeagueId] = useState('');
  const [form, setForm] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);

  const flash = (text, kind = 'ok') => {
    setNotice({ text, kind });
    setTimeout(() => setNotice(null), 4000);
  };
  const onError = useCallback((err) => { onAuthError(err); flash(err.message, 'error'); }, [onAuthError]);

  useEffect(() => {
    api('/admin/leagues').then((list) => {
      setLeagues(list);
      if (list.length) setLeagueId(String((list.find((l) => l.slug === 'fliptop') || list[0]).id));
    }).catch(onError);
  }, [onError]);

  useEffect(() => {
    if (!leagueId) return;
    setForm(null);
    api(`/admin/leagues/${leagueId}`).then((l) => setForm({
      ...l,
      people: l.people.map((p) => ({ ...blankPerson, ...p, role: p.role ?? '', photo_url: p.photo_url ?? '' })),
      champions: l.champions.map((c) => ({ ...c, runner_up_name: c.runner_up_name ?? '' })),
    })).catch(onError);
  }, [leagueId, onError]);

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));
  const setItem = (list, i, key, value) => setForm((f) => ({ ...f, [list]: f[list].map((x, j) => (j === i ? { ...x, [key]: value } : x)) }));
  const addItem = (list, blank, atStart = false) => setForm((f) => ({ ...f, [list]: atStart ? [{ ...blank }, ...f[list]] : [...f[list], { ...blank }] }));
  const removeItem = (list, i) => setForm((f) => ({ ...f, [list]: f[list].filter((_, j) => j !== i) }));
  const moveItem = (list, i, dir) => setForm((f) => {
    const next = [...f[list]];
    const j = i + dir;
    if (j < 0 || j >= next.length) return f;
    [next[i], next[j]] = [next[j], next[i]];
    return { ...f, [list]: next };
  });

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await api(`/admin/leagues/${leagueId}`, { method: 'PUT', body: form });
      flash(`Saved ${form.name}'s page`);
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <div className="filters">
        <select value={leagueId} onChange={(e) => setLeagueId(e.target.value)} aria-label="League">
          {leagues.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
        {form && <a className="hint" href={`/leagues/${form.slug}`} target="_blank" rel="noreferrer">View the public page</a>}
      </div>
      {notice && <div className={`notice ${notice.kind}`}>{notice.text}</div>}
      {!form ? <p className="empty">Loading…</p> : (
        <form className="league-form" onSubmit={save}>
          <fieldset>
            <legend>About</legend>
            <label>Description <span className="hint">Leave a blank line between paragraphs.</span>
              <textarea rows={6} value={form.description ?? ''} onChange={(e) => set('description', e.target.value)} />
            </label>
            <div className="row3">
              <label>Banner image link <span className="hint">https://… or /banners/file.jpg</span>
                <input value={form.banner_url ?? ''} onChange={(e) => set('banner_url', e.target.value)} placeholder="Uses the newest battle's thumbnail if empty" />
              </label>
              <label>Tournament name
                <input value={form.tournament_name ?? ''} onChange={(e) => set('tournament_name', e.target.value)} placeholder="Isabuhay" />
              </label>
              <label>Founded
                <input inputMode="numeric" value={form.founded_year ?? ''} onChange={(e) => set('founded_year', e.target.value)} placeholder="2010" />
              </label>
            </div>
          </fieldset>

          <fieldset>
            <legend>People behind the league <span className="hint">Shown in this order. Names link to an emcee profile when one exists.</span></legend>
            {form.people.map((p, i) => (
              <div key={i} className="item-row">
                <input value={p.name} onChange={(e) => setItem('people', i, 'name', e.target.value)} placeholder="Name" aria-label="Name" />
                <input value={p.role} onChange={(e) => setItem('people', i, 'role', e.target.value)} placeholder="Role, e.g. Founder and CEO" aria-label="Role" />
                <input value={p.photo_url} onChange={(e) => setItem('people', i, 'photo_url', e.target.value)} placeholder="Photo link (optional)" aria-label="Photo link" />
                <button type="button" onClick={() => moveItem('people', i, -1)} disabled={i === 0} aria-label="Move up">↑</button>
                <button type="button" onClick={() => moveItem('people', i, 1)} disabled={i === form.people.length - 1} aria-label="Move down">↓</button>
                <button type="button" onClick={() => removeItem('people', i)}>Remove</button>
              </div>
            ))}
            <button type="button" onClick={() => addItem('people', blankPerson)}>Add a person</button>
          </fieldset>

          <fieldset>
            <legend>{form.tournament_name || 'Tournament'} champions</legend>
            <div className="item-row head"><span>Year</span><span>Champion</span><span>Runner-up</span></div>
            {form.champions.map((c, i) => (
              <div key={i} className="item-row champs">
                <input inputMode="numeric" value={c.year} onChange={(e) => setItem('champions', i, 'year', e.target.value)} placeholder="2026" aria-label="Year" />
                <input value={c.champion_name} onChange={(e) => setItem('champions', i, 'champion_name', e.target.value)} placeholder="Champion" aria-label="Champion" />
                <input value={c.runner_up_name} onChange={(e) => setItem('champions', i, 'runner_up_name', e.target.value)} placeholder="Runner-up" aria-label="Runner-up" />
                <button type="button" onClick={() => removeItem('champions', i)}>Remove</button>
              </div>
            ))}
            <button type="button" onClick={() => addItem('champions', blankChampion, true)}>Add a year</button>
          </fieldset>

          <div className="save-bar">
            <button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save page'}</button>
          </div>
        </form>
      )}
    </section>
  );
}
