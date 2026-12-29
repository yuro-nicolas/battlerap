import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApi } from './shared.jsx';

/** Battles where this emcee, crew or record gets named, each opening at that line. */
export function Mentions({ kind, slug }) {
  const data = useApi(`/mentions/${kind}/${slug}`).data;
  const [all, setAll] = useState(false);
  if (!data?.items.length) return null;
  return (
    <section>
      <h2 className="section-title">Mentioned in {data.battles === 1 ? 'a battle' : `${data.battles} battles`}</h2>
      <ul className="line-hits">
        {data.items.slice(0, all ? 12 : 4).map((m) => (
          <li key={m.battle_id}><Link to={`/battles/${m.battle_id}?t=${m.at}`}><strong>{m.text}</strong><span>{m.speaker}, {m.title}</span></Link></li>
        ))}
      </ul>
      {!all && data.items.length > 4 && <button type="button" className="btn ghost small mentions-more" onClick={() => setAll(true)}>Show more</button>}
    </section>
  );
}
