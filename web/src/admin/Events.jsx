import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';

const EMPTY = { name: '', date: '', start_time: '', league_id: '', venue: '', city: '', lat: '', lng: '', source_url: '', poster_url: '', notes: '', card: '' };
const cardText = (card) => (card || []).map((m) => m.sides.map((s) => s.join(' & ')).join(' vs ')).join('\n');

export default function Events({ onAuthError }) {
  const [events, setEvents] = useState([]);
  const [leagues, setLeagues] = useState([]);
  const [places, setPlaces] = useState([]);
  const [editing, setEditing] = useState(null); // null = list, 'new' or an event id
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);

  const flash = (text, kind = 'ok') => {
    setNotice({ text, kind });
    setTimeout(() => setNotice(null), 4000);
  };
  const onError = useCallback((err) => {
    onAuthError(err);
    flash(err.message, 'error');
  }, [onAuthError]);

  const load = useCallback(async () => {
    try {
      setEvents(await api('/admin/events'));
    } catch (err) {
      onError(err);
    }
  }, [onError]);
  useEffect(() => {
    load();
    api('/admin/leagues').then(setLeagues).catch(onError);
    api('/admin/places').then(setPlaces).catch(onError);
  }, [load, onError]);

  const open = (e) => {
    setEditing(e ? e.id : 'new');
    setForm(e ? {
      ...EMPTY,
      ...Object.fromEntries(Object.entries(e).map(([k, v]) => [k, v ?? ''])),
      league_id: e.league_id ? String(e.league_id) : '',
      card: cardText(e.card),
    } : EMPTY);
  };
  const set = (k) => (ev) => setForm((f) => ({ ...f, [k]: ev.target.value }));

  async function save(ev) {
    ev.preventDefault();
    setBusy(true);
    try {
      const body = { ...form, league_id: form.league_id || null };
      // A changed city should move the map pin unless exact coordinates were typed in.
      const before = events.find((e) => e.id === editing);
      if (before && before.city !== form.city && String(before.lat ?? '') === String(form.lat)) { body.lat = ''; body.lng = ''; }
      const res = editing === 'new'
        ? await api('/admin/events', { method: 'POST', body })
        : await api(`/admin/events/${editing}`, { method: 'PUT', body });
      flash(editing === 'new' ? 'Event added' : 'Event saved');
      await load();
      setEditing(res.id);
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!window.confirm(`Delete "${form.name}"? This can't be undone.`)) return;
    try {
      await api(`/admin/events/${editing}`, { method: 'DELETE' });
      flash('Event deleted');
      setEditing(null);
      load();
    } catch (err) {
      onError(err);
    }
  }

  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
  const current = events.find((e) => e.id === editing);
  if (editing === null) {
    const upcoming = events.filter((e) => e.date >= today).reverse();
    const past = events.filter((e) => e.date < today);
    const Row = ({ e }) => (
      <tr onClick={() => open(e)} className="clickable">
        <td className="num">{e.date}</td>
        <td><strong>{e.name}</strong></td>
        <td>{e.league || ''}</td>
        <td>{e.city || <span className="muted">No city</span>}</td>
        <td className="num">{(e.card || []).length}</td>
      </tr>
    );
    return (
      <section>
        <h2>Events <button className="primary small" onClick={() => open(null)}>Add event</button></h2>
        <p className="hint">Dated shows with a venue and a card. Once a league uploads a battle from the card, the event page links it.</p>
        {notice && <p className={`notice ${notice.kind}`}>{notice.text}</p>}
        {events.length === 0 ? <p className="empty">No events yet.</p> : (
          <table className="list">
            <thead><tr><th>Date</th><th>Event</th><th>League</th><th>City</th><th className="num">Matchups</th></tr></thead>
            <tbody>
              {upcoming.length > 0 && <tr className="group"><td colSpan={5}>Coming up</td></tr>}
              {upcoming.map((e) => <Row key={e.id} e={e} />)}
              {past.length > 0 && <tr className="group"><td colSpan={5}>Past</td></tr>}
              {past.map((e) => <Row key={e.id} e={e} />)}
            </tbody>
          </table>
        )}
      </section>
    );
  }

  return (
    <section>
      <h2>
        <button className="link" onClick={() => setEditing(null)}>Events</button> / {editing === 'new' ? 'New event' : form.name}
        {current?.slug && <a className="hint" href={`/events/${current.slug}`} target="_blank" rel="noreferrer">View the public page</a>}
      </h2>
      {notice && <p className={`notice ${notice.kind}`}>{notice.text}</p>}
      <form className="league-form" onSubmit={save}>
        <fieldset>
          <legend>Details</legend>
          <label>Name <input required value={form.name} onChange={set('name')} placeholder="Ahon 17" /></label>
          <div className="ev-row3">
            <label>Date <input type="date" required value={form.date} onChange={set('date')} /></label>
            <label>Start time <span className="hint">optional</span><input value={form.start_time} onChange={set('start_time')} placeholder="7 PM" /></label>
            <label>League
              <select value={form.league_id} onChange={set('league_id')}>
                <option value="">None or several</option>
                {leagues.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            </label>
          </div>
          <div className="ev-row2">
            <label>Venue <input value={form.venue} onChange={set('venue')} placeholder="Metrotent Convention Center" /></label>
            <label>City <span className="hint">Pick from the list to put it on the map</span>
              <input value={form.city} onChange={set('city')} list="ph-places" placeholder="Pasig" />
            </label>
          </div>
          <datalist id="ph-places">{places.map((p) => <option key={`${p.name}-${p.province}`} value={p.name}>{p.province}</option>)}</datalist>
          <details className="coords">
            <summary>Exact map spot {form.lat !== '' ? `(${Number(form.lat).toFixed(3)}, ${Number(form.lng).toFixed(3)})` : '(from the city)'}</summary>
            <div className="ev-row2">
              <label>Latitude <input inputMode="decimal" value={form.lat} onChange={set('lat')} placeholder="14.576" /></label>
              <label>Longitude <input inputMode="decimal" value={form.lng} onChange={set('lng')} placeholder="121.085" /></label>
            </div>
            <p className="hint">Leave empty to use the city’s center. In Google Maps, right-click the venue to copy its coordinates.</p>
          </details>
          <div className="ev-row2">
            <label>Event post link <span className="hint">The league’s announcement</span><input value={form.source_url} onChange={set('source_url')} placeholder="https://facebook.com/…" /></label>
            <label>Poster image link <span className="hint">optional</span><input value={form.poster_url} onChange={set('poster_url')} placeholder="https://…" /></label>
          </div>
          <label>Notes <span className="hint">optional, shown on the page</span><textarea rows={3} value={form.notes} onChange={set('notes')} /></label>
        </fieldset>
        <fieldset>
          <legend>Card <span className="hint">One matchup per line, like “Apoc vs Shernan”. Use &amp; for teams.</span></legend>
          <textarea rows={10} value={form.card} onChange={set('card')} placeholder={'Apoc vs Shernan\nLhipkram vs Sur Henyo'} />
        </fieldset>
        <div className="save-bar">
          <button className="primary" disabled={busy}>{busy ? 'Saving…' : editing === 'new' ? 'Add event' : 'Save event'}</button>
          {editing !== 'new' && <button type="button" className="danger" onClick={remove}>Delete event</button>}
        </div>
      </form>
    </section>
  );
}
