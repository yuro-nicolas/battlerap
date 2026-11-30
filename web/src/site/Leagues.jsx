import { Link } from 'react-router-dom';
import { Status, n, useApi, useTitle, year } from './shared.jsx';

export default function Leagues() {
  useTitle('Leagues');
  const state = useApi('/leagues');
  return (
    <div className="stack narrow-top">
      <header className="page-head"><h1 className="page-title">Leagues</h1></header>
      {!state.data ? <Status state={state} /> : (
        <div className="league-grid">
          {state.data.map((l) => (
            <Link key={l.slug} to={`/leagues/${l.slug}`} className="league-tile">
              <span className="league-tile-name">{l.name}</span>
              <span className="league-tile-meta">{n(l.battles)} battles, {n(l.emcees)} emcees, since {year(l.first)}</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
