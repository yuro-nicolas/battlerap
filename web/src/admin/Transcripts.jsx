import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';

const STATUS = { draft: 'Published', held: 'Held back', hidden: 'Hidden by you' };

export default function Transcripts({ onAuthError }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => api('/admin/transcripts').then(setData).catch((err) => { onAuthError(err); setError(err.message); }), [onAuthError]);
  useEffect(() => { load(); }, [load]);

  async function set(id, status) {
    setError('');
    try {
      await api(`/admin/transcripts/${id}/status`, { method: 'POST', body: { status } });
      await load();
    } catch (err) { onAuthError(err); setError(err.message); }
  }

  return (
    <section>
      <h2>Transcripts</h2>
      <p className="hint">Written and checked automatically through the day. Nothing here needs you; hide one if someone asks for it to come down.</p>
      {error && <p className="notice error">{error}</p>}
      {data && <p>{data.published} published, {data.held} held back, {data.waiting} battles waiting.</p>}
      {data?.items.length > 0 && (
        <table className="list">
          <thead><tr><th>Battle</th><th>Status</th><th>Lines</th><th>Second listen</th><th /></tr></thead>
          <tbody>
            {data.items.map((t) => (
              <tr key={t.battle_id}>
                <td><a href={`/battles/${t.battle_id}`} target="_blank" rel="noreferrer">{t.title}</a></td>
                <td>{STATUS[t.status]}{t.status === 'held' && t.error && <><br /><span className="muted">{t.error}</span></>}</td>
                <td>{t.lines}{t.fixed > 0 && ` (${t.fixed} fixed)`}</td>
                <td>{t.agreement == null ? 'None' : `${Math.round(t.agreement * 100)}% match`}</td>
                <td>{t.status === 'draft'
                  ? <button onClick={() => set(t.battle_id, 'hidden')}>Hide</button>
                  : t.lines > 0 && <button onClick={() => set(t.battle_id, 'draft')}>Publish</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {data && !data.items.length && <p className="empty">None yet. They appear here after the first run.</p>}
    </section>
  );
}
