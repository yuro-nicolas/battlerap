import { useEffect, useState } from 'react';
import { api } from '../api.js';

function describe(a) {
  const after = a.after_json || {};
  const before = a.before_json || {};
  switch (a.action) {
    case 'approve': {
      const names = (after.sides || []).map((s) => s.map((p) => p.name).join(' & ')).join(' vs ');
      return `Approved ${names}`;
    }
    case 'unapprove': return `Undid an approval${after.removed_emcees?.length ? ` (removed ${after.removed_emcees.map((e) => e.display_name).join(', ')})` : ''}`;
    case 'set_status': return `Moved a video from ${before.parse_status} to ${after.parse_status}`;
    case 'rename': return `Renamed ${before.display_name} to ${after.display_name}`;
    case 'edit_league': return `Edited ${after.name}'s page (${after.champions} champions)`;
    case 'create_tournament': return `Created ${after.name} ${after.year}`;
    case 'edit_tournament': return `Edited the ${after.name} ${after.year} bracket (${after.matches} matches)`;
    case 'delete_tournament': return `Deleted ${before.name} ${before.year}`;
    case 'merge': return `Merged ${before.merged?.display_name} into ${after.kept} (${after.battles_moved} battles)`;
    case 'hide_transcript': return 'Hid a transcript';
    case 'show_transcript': return 'Published a transcript';
    case 'delete_release': return `Removed the release ${after.title ?? ''}${after.reason ? ` by ${after.artist} (${after.reason})` : ''}`;
    default: return a.action;
  }
}

export default function Activity({ onAuthError }) {
  const [rows, setRows] = useState([]);
  useEffect(() => { api('/admin/audit').then(setRows).catch(onAuthError); }, [onAuthError]);
  return (
    <section>
      <p className="hint">Your last 100 changes.</p>
      <table className="list">
        <thead><tr><th>When</th><th>What</th></tr></thead>
        <tbody>
          {rows.map((a) => (
            <tr key={a.id}>
              <td className="when">{new Date(a.created_at).toLocaleString('en-PH')}</td>
              <td>{describe(a)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length === 0 && <p className="empty">No changes yet.</p>}
    </section>
  );
}
