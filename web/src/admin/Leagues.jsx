import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import Channels from './Channels.jsx';

const blankChampion = { series: '', event: '', year: '', champion_name: '' };

export default function Leagues({ onAuthError }) {
  const [leagues, setLeagues] = useState([]);
  const [leagueId, setLeagueId] = useState('');
  const [form, setForm] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const [newName, setNewName] = useState('');
  const [places, setPlaces] = useState([]);
  const loadedCity = useRef(null);
  const loadedSpot = useRef('');
  const placeFor = (city) => {
    const [name, province] = String(city).split(',').map((x) => x.trim().toLowerCase());
    return places.find((p) => p.name.toLowerCase() === name && (!province || p.province.toLowerCase() === province));
  };
  useEffect(() => { api('/admin/places').then(setPlaces).catch(() => {}); }, []);

  const flash = (text, kind = 'ok') => {
    setNotice({ text, kind });
    setTimeout(() => setNotice(null), 4000);
  };
  const onError = useCallback((err) => { onAuthError(err); flash(err.message, 'error'); }, [onAuthError]);

  const loadLeagues = useCallback((selectId) => api('/admin/leagues').then((list) => {
    setLeagues(list);
    if (selectId) setLeagueId(String(selectId));
    else if (list.length) setLeagueId((cur) => cur || String((list.find((l) => l.slug === 'fliptop') || list[0]).id));
  }).catch(onError), [onError]);
  useEffect(() => { loadLeagues(); }, [loadLeagues]);

  async function addLeague(e) {
    e.preventDefault();
    try {
      const res = await api('/admin/leagues', { method: 'POST', body: { name: newName } });
      flash(`Added ${newName.trim()}. Now add its YouTube channel.`);
      setNewName('');
      loadLeagues(res.id);
    } catch (err) {
      onError(err);
    }
  }

  useEffect(() => {
    if (!leagueId) return;
    setForm(null);
    api(`/admin/leagues/${leagueId}`).then((l) => { loadedCity.current = l.city; loadedSpot.current = l.lat ?? ''; return l; }).then((l) => setForm({
      ...l,
      champions: l.champions.map((c) => ({ ...blankChampion, ...c, event: c.event ?? '' })),
    })).catch(onError);
  }, [leagueId, onError]);

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));
  const setItem = (list, i, key, value) => setForm((f) => ({ ...f, [list]: f[list].map((x, j) => (j === i ? { ...x, [key]: value } : x)) }));
  // A new row copies the tournament of the row above it, since most rows continue a series.
  const addChampion = (after) => setForm((f) => {
    const next = [...f.champions];
    const base = next[after] ?? next.at(-1);
    next.splice(after + 1, 0, { ...blankChampion, series: base?.series ?? '' });
    return { ...f, champions: next };
  });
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
      // A new town from the list should move the pin, unless coordinates were typed for it.
      const body = { ...form };
      if (form.city !== loadedCity.current && String(form.lat ?? '') === String(loadedSpot.current)) { body.lat = ''; body.lng = ''; body.region = ''; }
      await api(`/admin/leagues/${leagueId}`, { method: 'PUT', body });
      const fresh = await api(`/admin/leagues/${leagueId}`);
      setForm((f) => ({ ...f, city: fresh.city, region: fresh.region, lat: fresh.lat, lng: fresh.lng }));
      loadedCity.current = fresh.city;
      loadedSpot.current = fresh.lat ?? '';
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
        <form className="add-league" onSubmit={addLeague}>
          <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="New league name" aria-label="New league name" />
          <button disabled={!newName.trim()}>Add league</button>
        </form>
      </div>
      {notice && <div className={`notice ${notice.kind}`}>{notice.text}</div>}
      {leagueId && form && <Channels leagueId={Number(leagueId)} leagueName={form.name} onError={onError} flash={flash} />}
      {!form ? <p className="empty">Loading…</p> : (
        <form className="league-form" onSubmit={save}>
          <fieldset>
            <legend>About</legend>
            <label>Description <span className="hint">Leave a blank line between paragraphs.</span>
              <textarea rows={6} value={form.description ?? ''} onChange={(e) => set('description', e.target.value)} />
            </label>
            <div className="row2">
              <label>Banner image link <span className="hint">https://… or /banners/file.jpg</span>
                <input value={form.banner_url ?? ''} onChange={(e) => set('banner_url', e.target.value)} placeholder="Uses the newest battle's thumbnail if empty" />
              </label>
              <label>Founded
                <input inputMode="numeric" value={form.founded_year ?? ''} onChange={(e) => set('founded_year', e.target.value)} placeholder="2010" />
              </label>
            </div>
            <label>Hometown <span className="hint">Puts the league on the Leagues map. Pick a suggestion, or type any town and add its coordinates below.</span>
              <input value={form.city ?? ''} onChange={(e) => set('city', e.target.value)} list="ph-places" placeholder="Mabalacat, Pampanga" />
            </label>
            <datalist id="ph-places">{places.map((p) => <option key={`${p.name}-${p.province}`} value={`${p.name}, ${p.province}`} />)}</datalist>
            <details className="coords" open={form.city && !placeFor(form.city) ? true : undefined}>
              <summary>Exact map spot {form.lat != null && form.lat !== '' ? `(${Number(form.lat).toFixed(3)}, ${Number(form.lng).toFixed(3)}${form.region ? `, ${form.region}` : ''})` : '(from the town list)'}</summary>
              <div className="ev-row3">
                <label>Latitude <input inputMode="decimal" value={form.lat ?? ''} onChange={(e) => set('lat', e.target.value)} placeholder="15.223" /></label>
                <label>Longitude <input inputMode="decimal" value={form.lng ?? ''} onChange={(e) => set('lng', e.target.value)} placeholder="120.574" /></label>
                <label>Province <input value={form.region ?? ''} onChange={(e) => set('region', e.target.value)} placeholder="Pampanga" /></label>
              </div>
              <p className="hint">Needed only for towns that aren’t suggested. In Google Maps, right-click the town and click the numbers to copy them.</p>
            </details>
          </fieldset>

          <fieldset>
            <legend>Champions <span className="hint">Each tournament becomes its own row on the page, in the order it first appears here. Write teams as "A &amp; B".</span></legend>
            <div className="item-row champs head"><span>Tournament</span><span>Edition (optional)</span><span>Year</span><span>Champion</span></div>
            {form.champions.map((c, i) => (
              <div key={i} className="item-row champs">
                <input value={c.series} onChange={(e) => setItem('champions', i, 'series', e.target.value)} placeholder="Isabuhay" aria-label="Tournament" list="series-list" />
                <input value={c.event} onChange={(e) => setItem('champions', i, 'event', e.target.value)} placeholder="Optional" aria-label="Edition" />
                <input inputMode="numeric" value={c.year} onChange={(e) => setItem('champions', i, 'year', e.target.value)} placeholder="2026" aria-label="Year" />
                <input value={c.champion_name} onChange={(e) => setItem('champions', i, 'champion_name', e.target.value)} placeholder="Champion, or A & B" aria-label="Champion" />
                <button type="button" onClick={() => addChampion(i)} aria-label="Add a row below">+</button>
                <button type="button" onClick={() => moveItem('champions', i, -1)} disabled={i === 0} aria-label="Move up">↑</button>
                <button type="button" onClick={() => moveItem('champions', i, 1)} disabled={i === form.champions.length - 1} aria-label="Move down">↓</button>
                <button type="button" onClick={() => removeItem('champions', i)}>Remove</button>
              </div>
            ))}
            <datalist id="series-list">
              {[...new Set(form.champions.map((c) => c.series).filter(Boolean))].map((x) => <option key={x} value={x} />)}
            </datalist>
            <button type="button" onClick={() => addChampion(form.champions.length - 1)}>Add a champion</button>
          </fieldset>

          <div className="save-bar">
            <button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save page'}</button>
          </div>
        </form>
      )}
    </section>
  );
}
