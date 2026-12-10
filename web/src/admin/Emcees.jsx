import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import EmceeProfile from './EmceeProfile.jsx';

function EmceeRow({ emcee, picked, onPick, onSaved, onError, onEdit }) {
  const [name, setName] = useState(emcee.display_name);
  const [busy, setBusy] = useState(false);
  const dirty = name.trim() !== emcee.display_name;

  async function save() {
    setBusy(true);
    try {
      await api(`/admin/emcees/${emcee.id}`, { method: 'PATCH', body: { display_name: name } });
      onSaved(`Renamed to ${name.trim()}`);
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <tr>
      <td className="check"><input type="checkbox" checked={picked} onChange={(e) => onPick(emcee, e.target.checked)} aria-label="Pick for merge" /></td>
      <td>
        <input className="name" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && dirty && save()} />
        {dirty && <button className="primary small" onClick={save} disabled={busy}>Save</button>}
      </td>
      <td className="num">{emcee.battles}</td>
      <td className="aliases">{(emcee.aliases || []).filter((a) => a !== emcee.display_name).join(', ')}</td>
      <td className="actions"><button className="small" onClick={() => onEdit(emcee.id)}>Profile</button></td>
    </tr>
  );
}

export default function Emcees({ onAuthError }) {
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [list, setList] = useState([]);
  const [picked, setPicked] = useState([]);
  const [keepId, setKeepId] = useState(null);
  const [notice, setNotice] = useState(null);
  const [editing, setEditing] = useState(null);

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
      setList(await api(`/admin/emcees${search ? `?q=${encodeURIComponent(search)}` : ''}`));
    } catch (err) {
      onError(err);
    }
  }, [search, onError]);
  useEffect(() => { load(); }, [load]);

  const onPick = (emcee, on) => {
    setPicked((prev) => {
      const next = on ? [...prev.filter((p) => p.id !== emcee.id), emcee].slice(-2) : prev.filter((p) => p.id !== emcee.id);
      if (!next.some((p) => p.id === keepId)) setKeepId(next[0]?.id ?? null);
      return next;
    });
  };

  async function merge() {
    const keep = picked.find((p) => p.id === keepId);
    const dupe = picked.find((p) => p.id !== keepId);
    try {
      const res = await api('/admin/emcees/merge', { method: 'POST', body: { keepId: keep.id, mergeId: dupe.id } });
      flash(`Merged ${dupe.display_name} into ${keep.display_name} (${res.battlesMoved} battles moved)`);
      setPicked([]);
      load();
    } catch (err) {
      onError(err);
    }
  }

  if (editing) {
    return (
      <>
        {notice && <div className={`notice ${notice.kind}`}>{notice.text}</div>}
        <EmceeProfile emceeId={editing} onBack={() => { setEditing(null); load(); }} onError={onError} flash={flash} />
      </>
    );
  }

  return (
    <section>
      <div className="filters">
        <form onSubmit={(e) => { e.preventDefault(); setSearch(q); }}>
          <input type="search" placeholder="Search names and aliases" value={q} onChange={(e) => setQ(e.target.value)} />
        </form>
        <span className="hint">Tick two emcees to merge a duplicate. Renaming keeps the old spelling as an alias.</span>
      </div>

      {picked.length === 2 && (
        <div className="bulkbar">
          <span>Keep:</span>
          {picked.map((p) => (
            <label key={p.id} className="inline">
              <input type="radio" name="keep" checked={keepId === p.id} onChange={() => setKeepId(p.id)} />
              {p.display_name} ({p.battles})
            </label>
          ))}
          <button className="primary" onClick={merge}>Merge the other into it</button>
          <button className="link" onClick={() => setPicked([])}>Cancel</button>
        </div>
      )}

      {notice && <div className={`notice ${notice.kind}`}>{notice.text}</div>}

      <table className="list">
        <thead>
          <tr><th className="check" /><th>Name</th><th className="num">Battles</th><th>Other spellings</th><th /></tr>
        </thead>
        <tbody>
          {list.map((e) => (
            <EmceeRow
              key={`${e.id}-${e.display_name}`}
              emcee={e}
              picked={picked.some((p) => p.id === e.id)}
              onPick={onPick}
              onSaved={(m) => { flash(m); load(); }}
              onError={onError}
              onEdit={setEditing}
            />
          ))}
        </tbody>
      </table>
      {list.length === 0 && <p className="empty">No emcees yet. They're created when you approve battles.</p>}
      {list.length === 100 && <p className="hint">Showing the top 100. Search to find others.</p>}
    </section>
  );
}
