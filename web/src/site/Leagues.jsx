import { Link } from 'react-router-dom';
import { Status, n, useApi, useTitle, year } from './shared.jsx';

export default function Leagues() {
  useTitle('Leagues');
  const state = useApi('/leagues');
  if (!state.data) return <Status state={state} />;
  return (
    <>
      <h1 className="page-title">Leagues</h1>
      <ul className="leagues">
        {state.data.map((l) => (
          <li key={l.slug}>
            <Link to={`/leagues/${l.slug}`} className="leagues-name">{l.name}</Link>
            <p>{n(l.battles)} battles and {n(l.emcees)} emcees since {year(l.first)}.</p>
          </li>
        ))}
      </ul>
    </>
  );
}
