import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../api.js';
import { PhotoCropper } from './EmceeProfile.jsx';

const KINDS = [['crew', 'Crew'], ['group', 'Group'], ['label', 'Label']];
const RKINDS = [['album', 'Album'], ['ep', 'EP'], ['single', 'Single'], ['mixtape', 'Mixtape']];
const CREW_LINKS = [['facebook', 'Facebook'], ['instagram', 'Instagram'], ['youtube', 'YouTube'], ['spotify', 'Spotify']];
const blankMember = { name: '', role: '', since: '', until: '' };
const blankTrack = { title: '', artist: '', spotify_url: '', youtube_url: '' };

async function upload(url, blob) {
  const res = await fetch(url, { method: 'PUT', headers: { 'content-type': blob.type }, body: blob, credentials: 'same-origin' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error || 'Upload failed');
  return data;
}

/** Square image box: current image, choose, crop, save, remove. */
function ImageBox({ title, current, saveUrl, onSaved, onRemove, onError, hint, disabled }) {
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  return (
    <fieldset className="photo-box">
      <legend>{title}</legend>
      {disabled ? <p className="hint">Save first, then add an image.</p> : file ? (
        <PhotoCropper file={file} busy={busy} onCancel={() => setFile(null)} onSave={async (blob) => {
          setBusy(true);
          try { onSaved(await upload(saveUrl, blob)); setFile(null); } catch (err) { onError(err); } finally { setBusy(false); }
        }} />
      ) : (
        <>
          {current ? <img className="photo-current" src={current} alt="" /> : <div className="photo-current empty">No image</div>}
          <div className="row-actions">
            <label className="button">{current ? 'Change' : 'Choose image'}
              <input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => { if (e.target.files[0]) setFile(e.target.files[0]); e.target.value = ''; }} />
            </label>
            {current && onRemove && <button type="button" className="danger" onClick={onRemove}>Remove</button>}
          </div>
          {hint && <p className="hint">{hint}</p>}
        </>
      )}
    </fieldset>
  );
}

function Rows({ items, setItems, blank, columns, head }) {
  // Changing a YouTube link by hand means it's no longer "found automatically".
  const set = (i, k, v) => setItems(items.map((x, j) => (j === i ? { ...x, [k]: v, ...(k === 'youtube_url' ? { youtube_auto: false } : {}) } : x)));
  const move = (i, d) => { const n = [...items]; const j = i + d; if (j < 0 || j >= n.length) return; [n[i], n[j]] = [n[j], n[i]]; setItems(n); };
  return (
    <>
      <div className="item-row music head" style={{ '--cols': columns.map((c) => c[2]).join(' ') }}>{head && <span className="rowno">#</span>}{columns.map(([, label]) => <span key={label}>{label}</span>)}</div>
      {items.map((it, i) => (
        <div key={i} className="item-row music" style={{ '--cols': columns.map((c) => c[2]).join(' ') }}>
          {head && <span className="rowno">{i + 1}</span>}
          {columns.map(([k, label, , ph]) => {
            const input = <input key={k} value={it[k] ?? ''} onChange={(e) => set(i, k, e.target.value)} placeholder={ph} aria-label={label} />;
            return k === 'youtube_url' && it.youtube_auto && it[k]
              ? <span key={k} className="auto-cell">{input}<a className="auto-tag" href={it[k]} target="_blank" rel="noreferrer" title="Found automatically on YouTube. Open it to check, or paste a different link.">auto</a></span>
              : input;
          })}
          <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up">↑</button>
          <button type="button" onClick={() => move(i, 1)} disabled={i === items.length - 1} aria-label="Move down">↓</button>
          <button type="button" onClick={() => setItems(items.filter((_, j) => j !== i))}>Remove</button>
        </div>
      ))}
      <button type="button" onClick={() => setItems([...items, { ...blank }])}>Add a row</button>
    </>
  );
}

function CrewEditor({ id, onBack, onError, flash, places }) {
  const [c, setC] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (id === 'new') { setC({ name: '', kind: 'crew', founded_year: '', hometown: '', description: '', links: {}, members: [{ ...blankMember }] }); return; }
    api(`/admin/music/crews/${id}`).then((x) => setC({ ...x, hometown: x.hometown ? [x.hometown, x.region].filter(Boolean).join(', ') : '', members: x.members.length ? x.members : [{ ...blankMember }] })).catch(onError);
  }, [id, onError]);
  if (!c) return <p className="empty">Loading…</p>;
  const set = (k) => (e) => setC((x) => ({ ...x, [k]: e.target.value }));

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = id === 'new' ? await api('/admin/music/crews', { method: 'POST', body: c }) : await api(`/admin/music/crews/${id}`, { method: 'PUT', body: c });
      flash(`Saved ${c.name}`);
      if (id === 'new') onBack(res.id); else setC((x) => ({ ...x, slug: res.slug }));
    } catch (err) { onError(err); } finally { setBusy(false); }
  }
  async function remove() {
    if (!window.confirm(`Delete ${c.name}? Its releases stay.`)) return;
    try { await api(`/admin/music/crews/${id}`, { method: 'DELETE' }); flash('Crew deleted'); onBack(null); } catch (err) { onError(err); }
  }

  return (
    <section>
      <h2><button className="link" onClick={() => onBack(null)}>Crews</button> / {id === 'new' ? 'New crew' : c.name}
        {c.slug && <a className="hint" href={`/crews/${c.slug}`} target="_blank" rel="noreferrer">View the public page</a>}</h2>
      <div className="profile-editor">
        <ImageBox title="Logo or photo" current={c.image_url} disabled={id === 'new'} saveUrl={`/api/admin/music/crews/${id}/image`} onError={onError}
          onSaved={(r) => { setC((x) => ({ ...x, image_url: r.url })); flash('Image saved'); }}
          onRemove={async () => { await api(`/admin/music/crews/${id}/image`, { method: 'DELETE' }); setC((x) => ({ ...x, image_url: null })); }} />
        <form className="league-form" onSubmit={save}>
          <fieldset>
            <legend>About</legend>
            <div className="ev-row3">
              <label>Name <input required value={c.name} onChange={set('name')} placeholder="Uprising Records" /></label>
              <label>Kind <select value={c.kind} onChange={set('kind')}>{KINDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
              <label>Founded <input inputMode="numeric" value={c.founded_year ?? ''} onChange={set('founded_year')} placeholder="2012" /></label>
            </div>
            <label>Hometown <input value={c.hometown ?? ''} onChange={set('hometown')} list="ph-places-crew" placeholder="Quezon City, Metro Manila" /></label>
            <datalist id="ph-places-crew">{places.map((x) => <option key={`${x.name}-${x.province}`} value={`${x.name}, ${x.province}`} />)}</datalist>
            <label>Description <textarea rows={5} value={c.description ?? ''} onChange={set('description')} /></label>
            <div className="ev-row2">
              {CREW_LINKS.map(([k, l]) => <label key={k}>{l}<input value={c.links?.[k] ?? ''} onChange={(e) => setC((x) => ({ ...x, links: { ...x.links, [k]: e.target.value } }))} placeholder="https://" /></label>)}
            </div>
          </fieldset>
          <fieldset>
            <legend>Members <span className="hint">Write names as they're known; battle emcees link to their profiles by themselves.</span></legend>
            <Rows items={c.members} setItems={(members) => setC((x) => ({ ...x, members }))} blank={blankMember}
              columns={[['name', 'Name', '1.4fr', 'Name'], ['role', 'Role', '1fr', 'Artist, producer, founder'], ['since', 'Since', '80px', '2012'], ['until', 'Until', '80px', '']]} />
          </fieldset>
          <div className="save-bar">
            <button className="primary" disabled={busy}>{busy ? 'Saving…' : id === 'new' ? 'Add crew' : 'Save crew'}</button>
            {id !== 'new' && <button type="button" className="danger" onClick={remove}>Delete crew</button>}
          </div>
        </form>
      </div>
    </section>
  );
}

function ReleaseEditor({ id, onBack, onError, flash }) {
  const [r, setR] = useState(null);
  const [busy, setBusy] = useState(false);
  const [paste, setPaste] = useState('');
  useEffect(() => {
    if (id === 'new') { setR({ title: '', kind: 'album', year: '', artist: '', spotify_url: '', youtube_url: '', cover_url: '', notes: '', tracks: [{ ...blankTrack }] }); return; }
    api(`/admin/music/releases/${id}`).then((x) => setR({ ...x, tracks: x.tracks.length ? x.tracks : [{ ...blankTrack }] })).catch(onError);
  }, [id, onError]);
  const [finding, setFinding] = useState(false);
  const [budget, setBudget] = useState(null);
  useEffect(() => { if (id !== 'new') api('/admin/music/youtube-budget').then(setBudget).catch(() => {}); }, [id]);
  async function findOnYouTube() {
    setFinding(true);
    try {
      // Save first, so new tracks and edits are what gets searched.
      await api(`/admin/music/releases/${id}`, { method: 'PUT', body: r });
      const res = await api(`/admin/music/releases/${id}/match-youtube`, { method: 'POST' });
      const x = await api(`/admin/music/releases/${id}`);
      setR({ ...x, tracks: x.tracks.length ? x.tracks : [{ ...blankTrack }] });
      setBudget((b) => (b ? { ...b, searchesLeft: Math.floor(res.budgetLeft / 101) } : b));
      flash(res.stopped && !res.checked ? 'No YouTube searches left today. Try again tomorrow.'
        : `Found ${res.found} of ${res.checked} on YouTube${res.stopped ? ' (out of searches for today)' : ''}`);
    } catch (err) { onError(err); } finally { setFinding(false); }
  }
  if (!r) return <p className="empty">Loading…</p>;
  const set = (k) => (e) => setR((x) => ({ ...x, [k]: e.target.value }));

  async function fillFromSpotify() {
    try {
      const info = await api(`/admin/music/spotify-info?url=${encodeURIComponent(r.spotify_url)}`);
      setR((x) => ({ ...x, title: x.title || info.title || '', cover_url: info.cover_url || x.cover_url, spotify_url: info.spotify_url }));
      flash('Filled in from Spotify');
    } catch (err) { onError(err); }
  }
  function addPasted() {
    // One track per line: "Title" or "Title - feat. Someone".
    const rows = paste.split('\n').map((l) => l.replace(/^\s*\d+[.)]\s*/, '').trim()).filter(Boolean).map((l) => {
      const m = l.match(/^(.*?)\s*[-–(]\s*(?:feat\.?|ft\.?|featuring)\s*(.+?)\)?$/i);
      return { ...blankTrack, title: m ? m[1] : l, artist: m ? m[2] : '' };
    });
    setR((x) => ({ ...x, tracks: [...x.tracks.filter((t) => t.title), ...rows] }));
    setPaste('');
  }
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = id === 'new' ? await api('/admin/music/releases', { method: 'POST', body: r }) : await api(`/admin/music/releases/${id}`, { method: 'PUT', body: r });
      flash(`Saved ${r.title}`);
      if (id === 'new') onBack(res.id); else setR((x) => ({ ...x, slug: res.slug }));
    } catch (err) { onError(err); } finally { setBusy(false); }
  }
  async function remove() {
    if (!window.confirm(`Delete ${r.title}?`)) return;
    try { await api(`/admin/music/releases/${id}`, { method: 'DELETE' }); flash('Release deleted'); onBack(null); } catch (err) { onError(err); }
  }

  return (
    <section>
      <h2><button className="link" onClick={() => onBack(null)}>Releases</button> / {id === 'new' ? 'New release' : r.title}
        {r.slug && <a className="hint" href={`/releases/${r.slug}`} target="_blank" rel="noreferrer">View the public page</a>}</h2>
      <div className="profile-editor">
        <ImageBox title="Cover" current={r.uploaded_cover || r.cover_url || r.cover} disabled={id === 'new'} saveUrl={`/api/admin/music/releases/${id}/cover`} onError={onError}
          hint={r.uploaded_cover ? null : 'Without an upload, the cover comes from Spotify ("Fill from Spotify") or the first track’s YouTube video.'}
          onSaved={(x) => { setR((y) => ({ ...y, uploaded_cover: x.url })); flash('Cover saved'); }}
          onRemove={r.uploaded_cover ? async () => { await api(`/admin/music/releases/${id}/cover`, { method: 'DELETE' }); setR((y) => ({ ...y, uploaded_cover: null })); } : null} />
        <form className="league-form" onSubmit={save}>
          <fieldset>
            <legend>Release</legend>
            <div className="ev-row2">
              <label>Spotify link <span className="hint">album, EP or single</span>
                <input value={r.spotify_url ?? ''} onChange={set('spotify_url')} placeholder="https://open.spotify.com/album/…" />
              </label>
              <label>&nbsp;<button type="button" onClick={fillFromSpotify} disabled={!r.spotify_url}>Fill from Spotify</button></label>
            </div>
            <div className="ev-row3">
              <label>Title <input required value={r.title} onChange={set('title')} /></label>
              <label>Kind <select value={r.kind} onChange={set('kind')}>{RKINDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
              <label>Year <input inputMode="numeric" value={r.year ?? ''} onChange={set('year')} placeholder="2020" /></label>
            </div>
            <label>By <span className="hint">The artist or crew, as credited. Several: "A & B".</span>
              <input required value={r.artist} onChange={set('artist')} placeholder="Uprising Records" />
            </label>
            <div className="ev-row2">
              <label>YouTube link <span className="hint">optional, a playlist or video</span><input value={r.youtube_url ?? ''} onChange={set('youtube_url')} placeholder="https://www.youtube.com/playlist?list=…" /></label>
              <label>Cover image link <span className="hint">filled by Spotify, or paste one</span><input value={r.cover_url ?? ''} onChange={set('cover_url')} placeholder="https://" /></label>
            </div>
            <label>Notes <span className="hint">optional, shown on the page. No lyrics.</span><textarea rows={3} value={r.notes ?? ''} onChange={set('notes')} /></label>
          </fieldset>
          <fieldset>
            <legend>Tracks <span className="hint">Each track can have its own Spotify track link and/or YouTube video. Tracks with neither are listed but can’t be played.</span></legend>
            <Rows head items={r.tracks} setItems={(tracks) => setR((x) => ({ ...x, tracks }))} blank={blankTrack}
              columns={[['title', 'Title', '1.3fr', 'Title'], ['artist', 'Featuring', '1fr', 'feat. names'], ['spotify_url', 'Spotify track', '1fr', 'https://open.spotify.com/track/…'], ['youtube_url', 'YouTube video', '1fr', 'https://youtu.be/…']]} />
            {id !== 'new' && (
              <p className="yt-find">
                <button type="button" onClick={findOnYouTube} disabled={finding || !r.tracks.some((t) => t.title && !t.youtube_url)}>
                  {finding ? 'Searching YouTube…' : 'Find on YouTube'}
                </button>
                <span className="hint">YouTube plays full songs for everyone (Spotify only does for Premium). Fills empty YouTube cells with the official upload when it’s sure; saved tracks are also checked every hour. {budget && `${budget.searchesLeft} searches left today.`}</span>
              </p>
            )}
            <details className="coords">
              <summary>Paste a tracklist</summary>
              <textarea rows={6} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={'1. Intro\n2. Song Title - feat. Someone'} />
              <button type="button" onClick={addPasted} disabled={!paste.trim()}>Add these tracks</button>
            </details>
          </fieldset>
          <div className="save-bar">
            <button className="primary" disabled={busy}>{busy ? 'Saving…' : id === 'new' ? 'Add release' : 'Save release'}</button>
            {id !== 'new' && <button type="button" className="danger" onClick={remove}>Delete release</button>}
          </div>
        </form>
      </div>
    </section>
  );
}

const KIND_LABEL = { album: 'Album', ep: 'EP', single: 'Single', mixtape: 'Mixtape' };

/** Search MusicBrainz for an artist, tick their releases, import them with tracklists and covers. */
function MbImport({ onDone, onError, flash }) {
  const [q, setQ] = useState('');
  const [artists, setArtists] = useState(null);
  const [artist, setArtist] = useState(null);
  const [groups, setGroups] = useState(null);
  const [picked, setPicked] = useState(new Set());
  const [by, setBy] = useState('');
  const [busy, setBusy] = useState('');
  const [log, setLog] = useState([]);

  async function search(e) {
    e.preventDefault();
    setBusy('search'); setArtist(null); setGroups(null);
    try { setArtists(await api(`/admin/music/mb/artists?q=${encodeURIComponent(q)}`)); } catch (err) { onError(err); } finally { setBusy(''); }
  }
  async function choose(a) {
    setArtist(a); setBy(a.name); setPicked(new Set()); setLog([]); setBusy('groups');
    try { setGroups(await api(`/admin/music/mb/artists/${a.id}/groups`)); } catch (err) { onError(err); } finally { setBusy(''); }
  }
  async function importPicked() {
    setBusy('import');
    const list = groups.filter((g) => picked.has(g.id));
    for (const g of list) {
      try {
        const r = await api('/admin/music/mb/import', { method: 'POST', body: { group_id: g.id, artist: by } });
        setLog((l) => [...l, `Imported ${r.title}: ${r.tracks} tracks${r.cover ? ', with cover' : ''}`]);
        setGroups((gs) => gs.map((x) => (x.id === g.id ? { ...x, imported: r.slug } : x)));
      } catch (err) {
        setLog((l) => [...l, `${g.title}: ${err.message}`]);
      }
    }
    setPicked(new Set());
    setBusy('');
    flash(`Imported ${list.length} from MusicBrainz. Add Spotify or YouTube links to make them playable.`);
    onDone();
  }

  return (
    <fieldset className="mb-import">
      <legend>Import from MusicBrainz <span className="hint">Free, open music data: titles, years, tracklists, featured artists, and covers from the Cover Art Archive.</span></legend>
      <form className="row-actions" onSubmit={search}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Artist or group name" aria-label="Artist or group name" />
        <button className="primary" disabled={q.trim().length < 2 || !!busy}>{busy === 'search' ? 'Searching…' : 'Search'}</button>
      </form>
      {artists && !artist && (
        artists.length === 0 ? <p className="empty">No artists found. Try another spelling.</p> : (
          <ul className="mb-artists">
            {artists.map((a) => (
              <li key={a.id}><button type="button" onClick={() => choose(a)}>
                <strong>{a.name}</strong>
                <span>{[a.type, a.disambiguation, a.area || a.country, a.since && `since ${a.since}`].filter(Boolean).join(', ')}</span>
              </button></li>
            ))}
          </ul>
        )
      )}
      {artist && (
        <div className="mb-groups">
          <p><button type="button" className="link" onClick={() => setArtist(null)}>Other artists</button> / <strong>{artist.name}</strong></p>
          {busy === 'groups' && <p className="empty">Loading releases…</p>}
          {groups && groups.length === 0 && <p className="empty">MusicBrainz has no albums, EPs or singles for this artist yet.</p>}
          {groups && groups.length > 0 && (
            <>
              <label>Credit them as <span className="hint">How the “By” line reads, e.g. a crew name or “A & B”</span>
                <input value={by} onChange={(e) => setBy(e.target.value)} />
              </label>
              <ul className="mb-list">
                {groups.map((g) => (
                  <li key={g.id}>
                    <label className={g.imported ? 'done' : ''}>
                      <input type="checkbox" disabled={!!g.imported || busy === 'import'} checked={picked.has(g.id)}
                        onChange={(e) => setPicked((s) => { const n = new Set(s); if (e.target.checked) n.add(g.id); else n.delete(g.id); return n; })} />
                      <span className="mb-title">{g.title}</span>
                      <span className="mb-meta">{[KIND_LABEL[g.kind], g.year, ...g.secondary].filter(Boolean).join(', ')}</span>
                      {g.imported && <a href={`/releases/${g.imported}`} target="_blank" rel="noreferrer">Imported</a>}
                    </label>
                  </li>
                ))}
              </ul>
              <div className="row-actions">
                <button type="button" className="primary" disabled={!picked.size || !!busy} onClick={importPicked}>
                  {busy === 'import' ? 'Importing… (about a second each)' : `Import ${picked.size || ''} selected`}
                </button>
                <button type="button" onClick={() => setPicked(new Set(groups.filter((g) => !g.imported).map((g) => g.id)))} disabled={!!busy}>Select all</button>
              </div>
              {log.length > 0 && <ul className="mb-log">{log.map((l, i) => <li key={i}>{l}</li>)}</ul>}
            </>
          )}
        </div>
      )}
    </fieldset>
  );
}

export default function Music({ onAuthError }) {
  const [tab, setTab] = useState('crews');
  const [crews, setCrews] = useState([]);
  const [releases, setReleases] = useState([]);
  const [places, setPlaces] = useState([]);
  const [editing, setEditing] = useState(null);
  const [notice, setNotice] = useState(null);
  const [importing, setImporting] = useState(false);
  const flash = (text, kind = 'ok') => { setNotice({ text, kind }); setTimeout(() => setNotice(null), 5000); };
  const onError = useCallback((err) => { onAuthError(err); flash(err.message, 'error'); }, [onAuthError]);
  const load = useCallback(() => {
    api('/admin/music/crews').then(setCrews).catch(onError);
    api('/admin/music/releases').then(setReleases).catch(onError);
  }, [onError]);
  useEffect(() => { load(); api('/admin/places').then(setPlaces).catch(() => {}); }, [load]);
  const back = (newId) => { setEditing(newId); load(); };

  const note = notice && <p className={`notice ${notice.kind}`}>{notice.text}</p>;
  if (editing && tab === 'crews') return <>{note}<CrewEditor key={editing} id={editing} onBack={back} onError={onError} flash={flash} places={places} /></>;
  if (editing && tab === 'releases') return <>{note}<ReleaseEditor key={editing} id={editing} onBack={back} onError={onError} flash={flash} /></>;

  return (
    <section>
      <h2>Music <button className="primary small" onClick={() => setEditing('new')}>{tab === 'crews' ? 'Add crew' : 'Add release'}</button>
        {tab === 'releases' && <button className="small" onClick={() => setImporting(!importing)}>{importing ? 'Close import' : 'Import from MusicBrainz'}</button>}</h2>
      <div className="tabs">
        <button className={tab === 'crews' ? 'tab active' : 'tab'} onClick={() => setTab('crews')}>Crews and labels<span className="count">{crews.length}</span></button>
        <button className={tab === 'releases' ? 'tab active' : 'tab'} onClick={() => setTab('releases')}>Releases<span className="count">{releases.length}</span></button>
      </div>
      {note}
      {tab === 'releases' && importing && <MbImport onDone={load} onError={onError} flash={flash} />}
      {tab === 'crews' ? (
        crews.length === 0 ? <p className="empty">No crews yet.</p> : (
          <table className="list">
            <thead><tr><th>Name</th><th>Kind</th><th className="num">Founded</th><th className="num">Members</th></tr></thead>
            <tbody>{crews.map((c) => (
              <tr key={c.id} className="clickable" onClick={() => setEditing(c.id)}>
                <td><strong>{c.name}</strong></td><td>{KINDS.find(([v]) => v === c.kind)?.[1]}</td><td className="num">{c.founded_year ?? ''}</td><td className="num">{c.members}</td>
              </tr>
            ))}</tbody>
          </table>
        )
      ) : (
        releases.length === 0 ? <p className="empty">No releases yet.</p> : (
          <table className="list">
            <thead><tr><th>Title</th><th>By</th><th>Kind</th><th className="num">Year</th><th className="num">Tracks</th><th className="num">Playable</th></tr></thead>
            <tbody>{releases.map((x) => (
              <tr key={x.id} className="clickable" onClick={() => setEditing(x.id)}>
                <td><strong>{x.title}</strong></td><td>{x.artist}</td><td>{RKINDS.find(([v]) => v === x.kind)?.[1]}</td>
                <td className="num">{x.year ?? ''}</td><td className="num">{x.track_count}</td><td className="num">{x.playable || (x.spotify_url ? 'Album' : 0)}</td>
              </tr>
            ))}</tbody>
          </table>
        )
      )}
    </section>
  );
}
