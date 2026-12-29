import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';

const TABS = [['pending', 'To review'], ['approved', 'Accepted'], ['rejected', 'Dismissed']];
const KIND = { music: 'Music', removal: 'Removal request', event: 'Event', battle: 'Missing battle', result: 'Result', name: 'Name fix', other: 'Message', line: 'Transcript fix' };
const kindOf = (s) => (s.type === 'correction' ? s.payload.kind : s.type);

const ytLink = (id) => `https://www.youtube.com/watch?v=${id}`;

function Item({ sub, leagues, onDone, onError }) {
  const p = sub.payload;
  const kind = kindOf(sub);
  const pending = sub.status === 'pending';
  const [edits, setEdits] = useState({
    names: p.names || '',
    league_id: p.league_id ? String(p.league_id) : '',
    winner_side: p.winner_side,
    proof_url: p.proof_url || '',
    new_name: p.new_name || '', line_text: p.text || '',
    m_name: p.name || '', m_artist: p.artist || '', m_members: p.members || '', m_year: p.year ? String(p.year) : '',
    ev_name: p.name || '', ev_date: p.date || '', ev_city: p.city || '', ev_venue: p.venue || '', ev_card: p.card || '',
  });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setEdits((x) => ({ ...x, [k]: e.target.value }));

  async function act(action) {
    setBusy(true);
    try {
      let body = {};
      if (action === 'accept') {
        if (kind === 'battle') body = { names: edits.names.trim(), league_id: edits.league_id || null };
        if (kind === 'result') body = { winner_side: Number(edits.winner_side), proof_url: edits.proof_url.trim() };
        if (kind === 'name') body = { new_name: edits.new_name.trim() };
        if (kind === 'line') body = { text: edits.line_text.trim() };
        if (kind === 'music') body = { name: edits.m_name, artist: edits.m_artist, members: edits.m_members, year: edits.m_year || null };
        if (kind === 'event') body = { name: edits.ev_name, date: edits.ev_date, city: edits.ev_city, venue: edits.ev_venue, card: edits.ev_card, league_id: edits.league_id || null };
      }
      await api(`/admin/submissions/${sub.id}/${action}`, { method: 'POST', body });
      onDone(action === 'accept' ? 'Accepted and applied' : 'Dismissed');
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  }

  const acceptLabel = { music: p.kind === 'crew' ? 'Add crew' : 'Add release', removal: 'Mark done', event: 'Add event', battle: 'Add battle', result: 'Set winner', name: 'Rename', other: 'Mark done', line: 'Apply fix' }[kind];
  return (
    <li className="inbox-item">
      <header className="inbox-head">
        <span className={`kind kind-${kind}`}>{KIND[kind]}</span>
        <time>{new Date(sub.created_at).toLocaleString()}</time>
        {sub.contact && <span className="from">from {sub.contact}</span>}
      </header>

      {kind === 'battle' && (
        <div className="inbox-body with-thumb">
          <a href={ytLink(p.video_id)} target="_blank" rel="noreferrer" className="result-thumb">
            <img src={`https://i.ytimg.com/vi/${p.video_id}/mqdefault.jpg`} alt="" loading="lazy" />
          </a>
          <div className="inbox-fields">
            <a href={ytLink(p.video_id)} target="_blank" rel="noreferrer">{ytLink(p.video_id)}</a>
            {pending ? (
              <>
                <label>Names <input value={edits.names} onChange={set('names')} placeholder="Leave empty to read them from the video title" /></label>
                <label>League
                  <select value={edits.league_id} onChange={set('league_id')}>
                    <option value="">From the channel, or none</option>
                    {leagues.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                  </select>
                </label>
              </>
            ) : (
              <p>{p.names || 'Names from the title'}{sub.league_name && `, ${sub.league_name}`}</p>
            )}
          </div>
        </div>
      )}

      {kind === 'event' && (
        <div className="inbox-body">
          {pending ? (
            <div className="inbox-fields ev">
              <label>Name <input value={edits.ev_name} onChange={set('ev_name')} /></label>
              <label>Date <input type="date" value={edits.ev_date} onChange={set('ev_date')} /></label>
              <label>City <input value={edits.ev_city} onChange={set('ev_city')} /></label>
              <label>Venue <input value={edits.ev_venue} onChange={set('ev_venue')} /></label>
              <label>League
                <select value={edits.league_id} onChange={set('league_id')}>
                  <option value="">None</option>
                  {leagues.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
              </label>
              <label className="wide">Card <textarea rows={4} value={edits.ev_card} onChange={set('ev_card')} /></label>
            </div>
          ) : <p><strong>{p.name}</strong>, {p.date}{p.city && `, ${p.city}`}</p>}
          {p.source_url && <p>Post: <a href={p.source_url} target="_blank" rel="noreferrer">{p.source_url}</a></p>}
        </div>
      )}

      {kind === 'result' && (
        <div className="inbox-body">
          {sub.sides ? (
            <>
              <p><a href={sub.battle_video ? ytLink(sub.battle_video) : undefined} target="_blank" rel="noreferrer">{sub.battle_title}</a></p>
              <div className="result-sides">
                {sub.sides.map((s) => (
                  <button key={s.side} type="button" disabled={!pending} className={Number(edits.winner_side) === s.side ? 'side won' : 'side'}
                    onClick={() => setEdits((x) => ({ ...x, winner_side: s.side }))}>
                    {Number(edits.winner_side) === s.side && <span className="won-mark">Says won</span>}
                    {s.names}
                  </button>
                ))}
              </div>
              {pending && sub.current_winner && sub.current_winner !== p.winner_side && (
                <p className="warn-text">The site currently says {sub.sides.find((s) => s.side === sub.current_winner)?.names} won.</p>
              )}
              {pending
                ? <label>Proof <input value={edits.proof_url} onChange={set('proof_url')} placeholder="Leave empty to use the battle video" /></label>
                : p.proof_url && <p>Proof: <a href={p.proof_url} target="_blank" rel="noreferrer">{p.proof_url}</a></p>}
            </>
          ) : <p className="muted">That battle was removed.</p>}
        </div>
      )}

      {kind === 'name' && (
        <div className="inbox-body">
          <p>
            <a href={sub.emcee_slug ? `/emcees/${sub.emcee_slug}` : undefined} target="_blank" rel="noreferrer">{sub.emcee_name || p.old_name}</a>
            {' '}should be{' '}
            {pending ? <input className="name" value={edits.new_name} onChange={set('new_name')} /> : <strong>{p.new_name}</strong>}
          </p>
        </div>
      )}

      {kind === 'music' && (
        <div className="inbox-body">
          <p className="muted">{p.kind === 'crew' ? 'A crew or label' : 'A record'}</p>
          {pending ? (
            <div className="inbox-fields ev">
              <label>{p.kind === 'crew' ? 'Name' : 'Title'} <input value={edits.m_name} onChange={set('m_name')} /></label>
              {p.kind === 'crew'
                ? <label className="wide">Members <textarea rows={3} value={edits.m_members} onChange={set('m_members')} /></label>
                : <>
                    <label>By <input value={edits.m_artist} onChange={set('m_artist')} /></label>
                    <label>Year <input value={edits.m_year} onChange={set('m_year')} /></label>
                  </>}
            </div>
          ) : <p><strong>{p.name}</strong>{p.artist && ` by ${p.artist}`}</p>}
          {p.link && <p>Link: <a href={p.link} target="_blank" rel="noreferrer">{p.link}</a></p>}
          {pending && <p className="muted">Adding it creates the {p.kind === 'crew' ? 'crew' : 'release'}; open it in the Music tab afterwards to fill in the rest.</p>}
        </div>
      )}

      {kind === 'removal' && (
        <div className="inbox-body">
          <p>About: {/^https?:\/\//.test(p.page) || p.page.startsWith('/') ? <a href={p.page} target="_blank" rel="noreferrer">{p.page}</a> : p.page}</p>
          <p className="muted">Make the change yourself (remove the photo, edit the profile, hide the battle), then mark it done.</p>
        </div>
      )}

      {kind === 'line' && (
        <div className="inbox-body">
          <p><a href={`/battles/${p.battle_id}`} target="_blank" rel="noreferrer">{sub.battle_title}</a></p>
          <p className="muted">Now: {p.old_text}</p>
          {pending ? <label>Should be <input value={edits.line_text} onChange={set('line_text')} /></label> : <p>{p.text}</p>}
          {pending && <p className="muted">{p.checked ? `The second listen couldn't settle this one (${p.checked}).` : 'Will be checked against the video automatically, usually within a day.'}</p>}
        </div>
      )}

      {kind === 'other' && (
        <div className="inbox-body">
          {sub.battle_id && <p>About <a href={`/battles/${sub.battle_id}`} target="_blank" rel="noreferrer">{sub.battle_title}</a></p>}
          {!sub.battle_id && p.page && <p className="muted">Sent from {p.page}</p>}
        </div>
      )}

      {p.note && <blockquote className="inbox-note">{p.note}</blockquote>}

      {pending ? (
        <div className="inbox-actions">
          <button className="primary" disabled={busy} onClick={() => act('accept')}>{acceptLabel}</button>
          <button disabled={busy} onClick={() => act('dismiss')}>Dismiss</button>
        </div>
      ) : sub.admin_note && <p className="muted">Note: {sub.admin_note}</p>}
    </li>
  );
}

export default function Inbox({ onAuthError, onCount }) {
  const [tab, setTab] = useState('pending');
  const [items, setItems] = useState(null);
  const [counts, setCounts] = useState({});
  const [leagues, setLeagues] = useState([]);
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
      const [list, c] = await Promise.all([api(`/admin/submissions?status=${tab}`), api('/admin/submissions/counts')]);
      setItems(list);
      setCounts(c);
      onCount?.(c.pending || 0);
    } catch (err) {
      onError(err);
    }
  }, [tab, onError, onCount]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { api('/admin/leagues').then(setLeagues).catch(onError); }, [onError]);

  return (
    <section>
      <h2>Inbox</h2>
      <p className="hint">What visitors sent from the site. Accepting applies the change right away; it shows in Activity.</p>
      <div className="tabs">
        {TABS.map(([key, label]) => (
          <button key={key} className={tab === key ? 'tab active' : 'tab'} onClick={() => setTab(key)}>
            {label}{counts[key] ? <span className="count">{counts[key]}</span> : null}
          </button>
        ))}
      </div>
      {notice && <p className={`notice ${notice.kind}`}>{notice.text}</p>}
      {items && !items.length && <p className="empty">{tab === 'pending' ? 'Nothing to review.' : 'Nothing here yet.'}</p>}
      <ul className="inbox">
        {items?.map((s) => <Item key={s.id} sub={s} leagues={leagues} onDone={(t) => { flash(t); load(); }} onError={onError} />)}
      </ul>
    </section>
  );
}
