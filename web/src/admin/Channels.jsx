import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';

const when = (d) => (d ? new Date(d).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' }) : 'Never');
const ago = (d) => {
  const m = Math.round((Date.now() - new Date(d)) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};

/** Live-update status for one channel. */
function Live({ s }) {
  if (!s.active) return <span className="live off">Off (paused)</span>;
  const on = s.push_expires_at && new Date(s.push_expires_at) > new Date();
  if (s.push_error) return <span className="live err" title={s.push_error}>Problem: {s.push_error}</span>;
  if (on) {
    return (
      <span className="live on" title={`Subscribed until ${when(s.push_expires_at)}; renewed automatically`}>
        On{s.push_last_ping_at ? `, last upload message ${ago(s.push_last_ping_at)}` : ', waiting for the next upload'}
      </span>
    );
  }
  if (s.push_requested_at && Date.now() - new Date(s.push_requested_at) < 30 * 60000) return <span className="live wait">Waiting for YouTube to confirm</span>;
  return <span className="live off">Off</span>;
}

/** YouTube channels for one league: list, preview a new one, save it, collect now. */
export default function Channels({ leagueId, leagueName, onError, flash }) {
  const [sources, setSources] = useState([]);
  const [link, setLink] = useState('');
  const [pattern, setPattern] = useState('');
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState('');

  const load = useCallback(() => {
    api(`/admin/leagues/${leagueId}/sources`).then(setSources).catch(onError);
  }, [leagueId, onError]);
  useEffect(() => { load(); setPreview(null); setLink(''); setPattern(''); }, [load]);

  async function run(label, fn) {
    setBusy(label);
    try {
      await fn();
    } catch (err) {
      onError(err);
    } finally {
      setBusy('');
    }
  }

  const doPreview = (e) => {
    e?.preventDefault();
    run('preview', async () => {
      setPreview(await api('/admin/sources/preview', { method: 'POST', body: { channel: link, title_pattern: pattern } }));
    });
  };
  const save = () => run('save', async () => {
    const res = await api('/admin/sources', { method: 'POST', body: { league_id: leagueId, channel: link, title_pattern: pattern } });
    flash(`Added ${res.channel_title} to ${leagueName}. Click Collect now to pull its videos.`);
    setPreview(null);
    setLink('');
    setPattern('');
    load();
  });
  const collect = (s) => run(`collect-${s.id}`, async () => {
    const res = await api(`/admin/sources/${s.id}/collect`, { method: 'POST' });
    flash(res.approved
      ? `${res.source}: ${res.newVideos} new videos, ${res.approved} approved and live${res.newVideos - res.approved ? `, ${res.newVideos - res.approved} hidden (not battles or unreadable titles)` : ''}.`
      : `${res.source}: ${res.newVideos} new videos, ${res.parsed} with names read. They're in the review queue.`);
    load();
  });
  const [callback, setCallback] = useState(undefined);
  useEffect(() => { api('/admin/push/status').then((x) => setCallback(x.callback)).catch(() => {}); }, []);
  const goLive = (s) => run(`live-${s.id}`, async () => {
    await api(`/admin/sources/${s.id}/push`, { method: 'POST' });
    flash(`Asked YouTube to send ${s.channel_title}'s uploads. It confirms within a minute or so.`);
    load();
    setTimeout(load, 15000);
  });
  const toggle = (s) => run(`toggle-${s.id}`, async () => {
    await api(`/admin/sources/${s.id}`, { method: 'PATCH', body: { active: !s.active } });
    load();
  });

  const parsed = preview?.titles.filter((t) => t.status === 'parsed').length ?? 0;

  return (
    <fieldset>
      <legend>YouTube channels <span className="hint">With live updates on, YouTube tells the site about each upload within a minute or two; every channel is also checked every hour. Battles whose names are read go live automatically.</span></legend>
      {callback === null && sources.length > 0 && (
        <p className="hint">Live updates (new battles within a minute or two of upload) work on the online site. On this computer, channels are collected every hour or with Collect now.</p>
      )}
      {sources.length > 0 ? (
        <table className="list channels">
          <thead><tr><th>Channel</th><th className="num">Videos</th><th>Last checked</th><th>Live updates</th><th /></tr></thead>
          <tbody>
            {sources.map((s) => (
              <tr key={s.id} className={s.active ? '' : 'inactive'}>
                <td>
                  <a href={`https://www.youtube.com/channel/${s.channel_id}`} target="_blank" rel="noreferrer"><strong>{s.channel_title || s.channel_id}</strong></a>
                  {s.title_pattern && <div className="hint mono">Pattern: {s.title_pattern}</div>}
                  {!s.active && <div className="hint">Paused: not collected</div>}
                </td>
                <td className="num">{s.videos}</td>
                <td>{when(s.last_checked_at)}</td>
                <td><Live s={s} /></td>
                <td className="actions">
                  {callback && s.active && !(s.push_expires_at && new Date(s.push_expires_at) > new Date()) && (
                    <button onClick={() => goLive(s)} disabled={!!busy}>{busy === `live-${s.id}` ? 'Asking…' : 'Turn on live updates'}</button>
                  )}
                  <button className="primary" onClick={() => collect(s)} disabled={!!busy || !s.active}>
                    {busy === `collect-${s.id}` ? (s.last_checked_at ? 'Collecting…' : 'Collecting the full history…') : 'Collect now'}
                  </button>
                  <button onClick={() => toggle(s)} disabled={!!busy}>{s.active ? 'Pause' : 'Resume'}</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="empty">No channels yet. Add {leagueName}'s YouTube channel below.</p>}

      <form className="add-channel" onSubmit={doPreview}>
        <label>Channel link
          <input value={link} onChange={(e) => { setLink(e.target.value); setPreview(null); }} placeholder="https://www.youtube.com/@channel" />
        </label>
        <label>Title pattern <span className="hint">Optional. Only if the preview reads names wrong.</span>
          <input className="mono" value={pattern} onChange={(e) => { setPattern(e.target.value); setPreview(null); }} placeholder="^League - (?<a>.+?) vs (?<b>.+)$" />
        </label>
        <button disabled={!link.trim() || !!busy}>{busy === 'preview' ? 'Checking…' : 'Preview titles'}</button>
      </form>

      {preview && (
        <div className="preview">
          <p>
            <strong>{preview.title}</strong>: names read from {parsed} of {preview.titles.length} recent titles.
            {preview.already_used_by && <span className="warn-text"> This channel is already added to {preview.already_used_by}; saving moves it here.</span>}
          </p>
          <ul>
            {preview.titles.map((t, i) => (
              <li key={i} className={`pv-${t.status}`}>
                <span className="pv-title">{t.title}</span>
                <span className="pv-read">
                  {t.status === 'parsed' ? t.sides.map((s) => s.join(' & ')).join('  vs  ') : t.status === 'not_battle' ? 'Not a battle' : 'Needs review'}
                </span>
              </li>
            ))}
          </ul>
          <div className="pv-actions">
            <button className="primary" onClick={save} disabled={!!busy}>{busy === 'save' ? 'Saving…' : `Add to ${leagueName}`}</button>
            <span className="hint">Too many "Needs review"? Copy a few of these titles to Claude for a pattern.</span>
          </div>
        </div>
      )}
    </fieldset>
  );
}
