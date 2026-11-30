import { useCallback, useEffect, useState } from 'react';
import { api, parseSidesText, sidesToText } from '../api.js';

const TABS = [
  ['parsed', 'To approve'],
  ['needs_review', 'Needs review'],
  ['not_battle', 'Not battles'],
  ['approved', 'Approved'],
  ['rejected', 'Rejected'],
];

const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric' }) : '');

function Row({ video, status, selected, onSelect, onDone, onError }) {
  const original = sidesToText(video.parsed_json?.sides);
  const [text, setText] = useState(original);
  const [busy, setBusy] = useState(false);
  const unknown = new Set(video.unknown ?? []);
  const canEdit = status === 'parsed' || status === 'needs_review' || status === 'not_battle' || status === 'rejected';

  async function run(fn, message) {
    setBusy(true);
    try {
      await fn();
      onDone(message);
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  }

  const approve = () => run(async () => {
    const sides = parseSidesText(text);
    if (sides.length < 2) throw new Error('Type the names like "Alpha vs Bravo" or "A & B vs C & D"');
    const edited = text.trim() !== original.trim();
    await api(`/admin/videos/${video.id}/approve`, { method: 'POST', body: edited || !original ? { sides } : {} });
  }, 'Approved');
  const setStatus = (s, message) => run(() => api(`/admin/videos/${video.id}/status`, { method: 'POST', body: { status: s } }), message);
  const undo = () => run(() => api(`/admin/videos/${video.id}/unapprove`, { method: 'POST' }), 'Approval undone');

  return (
    <tr className={busy ? 'busy' : ''}>
      <td className="check">
        <input type="checkbox" checked={selected} onChange={(e) => onSelect(video.id, e.target.checked)} aria-label="Select" />
      </td>
      <td className="thumb">
        <a href={`https://www.youtube.com/watch?v=${video.youtube_video_id}`} target="_blank" rel="noreferrer">
          {video.thumbnail_url ? <img src={video.thumbnail_url} alt="" loading="lazy" /> : <span className="noimg" />}
        </a>
      </td>
      <td className="main">
        <a className="title" href={`https://www.youtube.com/watch?v=${video.youtube_video_id}`} target="_blank" rel="noreferrer">{video.title}</a>
        <div className="meta">{video.league} · {fmtDate(video.published_at)}</div>
        {canEdit ? (
          <input
            className="sides"
            value={text}
            placeholder="Type the names: A vs B"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && approve()}
          />
        ) : (
          <div className="sides-read">{original}</div>
        )}
        {status === 'parsed' && unknown.size > 0 && (
          <div className="chips">
            {[...unknown].map((n) => <span key={n} className="chip">new: {n}</span>)}
          </div>
        )}
      </td>
      <td className="actions">
        {status === 'approved' ? (
          <button onClick={undo} disabled={busy}>Undo</button>
        ) : (
          <>
            <button className="primary" onClick={approve} disabled={busy || !text.trim()}>Approve</button>
            {status !== 'not_battle' && <button onClick={() => setStatus('not_battle', 'Marked not a battle')} disabled={busy}>Not a battle</button>}
            {status !== 'rejected' && <button onClick={() => setStatus('rejected', 'Rejected')} disabled={busy}>Reject</button>}
          </>
        )}
      </td>
    </tr>
  );
}

export default function Queue({ onAuthError }) {
  const [status, setStatus] = useState('parsed');
  const [league, setLeague] = useState('');
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [knownOnly, setKnownOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [leagues, setLeagues] = useState([]);
  const [counts, setCounts] = useState({});
  const [data, setData] = useState({ items: [], total: 0, pageSize: 50 });
  const [selected, setSelected] = useState(new Set());
  const [notice, setNotice] = useState(null);
  const [bulkBusy, setBulkBusy] = useState(false);

  const flash = (text, kind = 'ok') => {
    setNotice({ text, kind });
    setTimeout(() => setNotice(null), 4000);
  };
  const onError = useCallback((err) => {
    onAuthError(err);
    flash(err.message, 'error');
  }, [onAuthError]);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ status, page });
    if (league) params.set('league', league);
    if (search) params.set('q', search);
    if (knownOnly && status === 'parsed') params.set('unknown', 'none');
    const countParams = league ? `?league=${league}` : '';
    try {
      const [list, c] = await Promise.all([api(`/admin/videos?${params}`), api(`/admin/videos/counts${countParams}`)]);
      setData(list);
      setCounts(c);
      setSelected(new Set());
    } catch (err) {
      onError(err);
    }
  }, [status, page, league, search, knownOnly, onError]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { api('/admin/leagues').then(setLeagues).catch(onError); }, [onError]);

  const changeTab = (s) => { setStatus(s); setPage(1); };
  const onSelect = (id, on) => setSelected((prev) => {
    const next = new Set(prev);
    if (on) next.add(id); else next.delete(id);
    return next;
  });
  const allSelected = data.items.length > 0 && data.items.every((v) => selected.has(v.id));
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(data.items.map((v) => v.id)));

  async function bulkApprove() {
    setBulkBusy(true);
    try {
      const res = await api('/admin/videos/bulk-approve', { method: 'POST', body: { ids: [...selected] } });
      const failed = res.failed.length ? ` ${res.failed.length} skipped: ${res.failed[0].error}.` : '';
      flash(`Approved ${res.approved}.${failed}`, res.failed.length ? 'warn' : 'ok');
      await load();
    } catch (err) {
      onError(err);
    } finally {
      setBulkBusy(false);
    }
  }

  async function approveAll() {
    const leagueName = leagues.find((l) => String(l.id) === String(league))?.name;
    const scope = [
      leagueName && `league: ${leagueName}`,
      search && `search: "${search}"`,
      knownOnly && 'only battles with no new names',
    ].filter(Boolean).join(', ');
    const ok = window.confirm(
      `Approve all ${data.total.toLocaleString()} battles${scope ? ` (${scope})` : ''} exactly as read?\n\n`
      + 'Each one can still be undone from the Approved tab.',
    );
    if (!ok) return;
    setBulkBusy(true);
    try {
      const res = await api('/admin/videos/approve-all', {
        method: 'POST',
        body: { league: league || undefined, q: search || undefined, unknown: knownOnly ? 'none' : undefined },
      });
      const failed = res.failed.length ? ` ${res.failed.length} skipped (they stay here to fix by hand).` : '';
      flash(`Approved ${res.approved.toLocaleString()} battles and created ${res.createdEmcees.toLocaleString()} emcee profiles.${failed}`, res.failed.length ? 'warn' : 'ok');
      await load();
    } catch (err) {
      onError(err);
    } finally {
      setBulkBusy(false);
    }
  }

  async function bulkStatus(s, label) {
    setBulkBusy(true);
    let done = 0;
    try {
      for (const id of selected) {
        await api(`/admin/videos/${id}/status`, { method: 'POST', body: { status: s } });
        done++;
      }
      flash(`${label}: ${done}`);
    } catch (err) {
      onError(err);
    } finally {
      setBulkBusy(false);
      await load();
    }
  }

  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));

  return (
    <section>
      <div className="tabs">
        {TABS.map(([key, label]) => (
          <button key={key} className={status === key ? 'tab active' : 'tab'} onClick={() => changeTab(key)}>
            {label} <span className="count">{(counts[key] ?? 0).toLocaleString()}</span>
          </button>
        ))}
      </div>

      <div className="filters">
        <select value={league} onChange={(e) => { setLeague(e.target.value); setPage(1); }}>
          <option value="">All leagues</option>
          {leagues.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
        <form onSubmit={(e) => { e.preventDefault(); setSearch(q); setPage(1); }}>
          <input type="search" placeholder="Search titles" value={q} onChange={(e) => setQ(e.target.value)} />
        </form>
        {status === 'parsed' && data.total > 0 && (
          <button className="primary approve-all" disabled={bulkBusy} onClick={approveAll}>
            {bulkBusy ? 'Approving…' : `Approve all ${data.total.toLocaleString()}`}
          </button>
        )}
        {status === 'parsed' && (
          <label className="inline">
            <input type="checkbox" checked={knownOnly} onChange={(e) => { setKnownOnly(e.target.checked); setPage(1); }} />
            Only battles with no new names
          </label>
        )}
      </div>

      {selected.size > 0 && (
        <div className="bulkbar">
          <span>{selected.size} selected</span>
          {status === 'parsed' && <button className="primary" disabled={bulkBusy} onClick={bulkApprove}>{bulkBusy ? 'Working…' : 'Approve as read'}</button>}
          {status !== 'approved' && status !== 'not_battle' && <button disabled={bulkBusy} onClick={() => bulkStatus('not_battle', 'Marked not a battle')}>Not battles</button>}
          {status !== 'approved' && status !== 'rejected' && <button disabled={bulkBusy} onClick={() => bulkStatus('rejected', 'Rejected')}>Reject</button>}
          <button className="link" onClick={() => setSelected(new Set())}>Clear</button>
        </div>
      )}

      {notice && <div className={`notice ${notice.kind}`}>{notice.text}</div>}

      {data.items.length === 0 ? (
        <p className="empty">Nothing here.</p>
      ) : (
        <table className="queue">
          <thead>
            <tr>
              <th className="check"><input type="checkbox" checked={allSelected} onChange={toggleAll} aria-label="Select page" /></th>
              <th colSpan={2}>Video {status !== 'approved' && <span className="hint">Edit names as "A vs B" or "A &amp; B vs C &amp; D", then Approve or press Enter</span>}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data.items.map((v) => (
              <Row
                key={`${v.id}-${v.parse_status}`}
                video={v}
                status={status}
                selected={selected.has(v.id)}
                onSelect={onSelect}
                onDone={(m) => { flash(m); load(); }}
                onError={onError}
              />
            ))}
          </tbody>
        </table>
      )}

      <div className="pager">
        <button disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
        <span>Page {page} of {pages} · {data.total.toLocaleString()} videos</span>
        <button disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
      </div>
    </section>
  );
}
