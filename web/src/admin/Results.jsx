import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';

function ResultRow({ battle, onSaved, onError }) {
  const [busy, setBusy] = useState(false);
  const [proofOpen, setProofOpen] = useState(false);
  const videoLink = battle.youtube_video_id ? `https://www.youtube.com/watch?v=${battle.youtube_video_id}` : '';
  const [proof, setProof] = useState(battle.result_source_url && battle.result_source_url !== videoLink ? battle.result_source_url : '');

  async function save(winnerSide) {
    setBusy(true);
    try {
      const res = await api(`/admin/battles/${battle.id}/result`, { method: 'POST', body: { winner_side: winnerSide, source_url: proof } });
      const winner = battle.sides.find((s) => s.side === res.winner_side);
      onSaved(battle.id, res, winner ? `${winner.names} won` : 'Result cleared');
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className={`result-row${battle.winner_side ? ' decided' : ''}`}>
      <a className="result-thumb" href={videoLink || undefined} target="_blank" rel="noreferrer" title="Watch on YouTube">
        {battle.thumbnail_url && <img src={battle.thumbnail_url} alt="" loading="lazy" />}
      </a>
      <div className="result-body">
        <p className="result-meta">
          {battle.league}{battle.battle_date && `, ${new Date(battle.battle_date).getFullYear()}`}
          {battle.format !== '1v1' && <span className="badge">{battle.format}, not counted in records</span>}
        </p>
        <div className="result-sides" role="group" aria-label="Who won?">
          {(battle.sides || []).map((s) => (
            <button
              key={s.side}
              className={battle.winner_side === s.side ? 'side won' : 'side'}
              disabled={busy}
              aria-pressed={battle.winner_side === s.side}
              onClick={() => save(s.side)}
            >
              {battle.winner_side === s.side && <span className="won-mark">Winner</span>}
              {s.names}
            </button>
          ))}
          {battle.winner_side && <button className="link" disabled={busy} onClick={() => save(null)}>Clear</button>}
        </div>
        <p className="result-proof">
          {proofOpen ? (
            <input
              type="url"
              placeholder={videoLink ? 'Proof link (leave empty to use the battle video)' : 'Proof link, e.g. the league’s results post'}
              value={proof}
              onChange={(e) => setProof(e.target.value)}
            />
          ) : (
            <button className="link" onClick={() => setProofOpen(true)}>
              {proof ? 'Proof: other link' : videoLink ? 'Proof: the battle video (change)' : 'Add a proof link'}
            </button>
          )}
        </p>
      </div>
    </li>
  );
}

export default function Results({ onAuthError }) {
  const [leagues, setLeagues] = useState([]);
  const [league, setLeague] = useState('');
  const [missing, setMissing] = useState(true);
  const [allFormats, setAllFormats] = useState(false);
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [notice, setNotice] = useState(null);

  const flash = (text, kind = 'ok') => {
    setNotice({ text, kind });
    setTimeout(() => setNotice(null), 3000);
  };
  const onError = useCallback((err) => {
    onAuthError(err);
    flash(err.message, 'error');
  }, [onAuthError]);

  useEffect(() => { api('/admin/leagues').then(setLeagues).catch(onError); }, [onError]);

  const load = useCallback(async () => {
    const qs = new URLSearchParams({ page });
    if (league) qs.set('league', league);
    if (missing) qs.set('missing', '1');
    if (allFormats) qs.set('format', 'all');
    if (search) qs.set('q', search);
    try {
      setData(await api(`/admin/results?${qs}`));
    } catch (err) {
      onError(err);
    }
  }, [page, league, missing, allFormats, search, onError]);
  useEffect(() => { load(); }, [load]);

  // Update the row in place, so it doesn't jump away while you're working down the list.
  const onSaved = (battleId, res, text) => {
    setData((d) => ({
      ...d,
      items: d.items.map((b) => (b.id === battleId ? { ...b, ...res } : b)),
      counts: { ...d.counts, decided: d.counts.decided + (res.winner_side ? 1 : 0) - (d.items.find((b) => b.id === battleId)?.winner_side ? 1 : 0) },
    }));
    flash(text);
  };

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return (
    <section>
      <h2>Results</h2>
      <p className="hint">
        Click the emcee who won. Records on the site count one-on-one battles only.
        {data && ` ${data.counts.decided.toLocaleString()} of ${data.counts.all.toLocaleString()} one-on-one battles have a result.`}
      </p>
      <form className="filters" onSubmit={(e) => { e.preventDefault(); setPage(1); setSearch(q.trim()); }}>
        <input type="search" placeholder="Search emcee or title" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={league} onChange={(e) => { setLeague(e.target.value); setPage(1); }}>
          <option value="">All leagues</option>
          {leagues.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
        <label><input type="checkbox" checked={missing} onChange={(e) => { setMissing(e.target.checked); setPage(1); }} /> Only battles without a result</label>
        <label><input type="checkbox" checked={allFormats} onChange={(e) => { setAllFormats(e.target.checked); setPage(1); }} /> Include 2v2 and group battles</label>
      </form>
      {notice && <p className={`notice ${notice.kind}`}>{notice.text}</p>}
      {data && !data.items.length && <p className="empty">{missing ? 'Every battle here has a result.' : 'No battles match.'}</p>}
      <ul className="results">
        {data?.items.map((b) => <ResultRow key={b.id} battle={b} onSaved={onSaved} onError={onError} />)}
      </ul>
      {pages > 1 && (
        <div className="pager">
          <button disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
          <span>Page {page} of {pages}</span>
          <button disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      )}
    </section>
  );
}
