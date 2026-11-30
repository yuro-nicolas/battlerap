import { Link, useSearchParams } from 'react-router-dom';
import { BattleRow, Status, n, useApi, useTitle } from './shared.jsx';
import { SearchBox } from './Layout.jsx';

export default function Search() {
  const [params] = useSearchParams();
  const q = params.get('q') || '';
  useTitle(q ? `Search: ${q}` : 'Search');
  const state = useApi(q.length >= 2 ? `/search?q=${encodeURIComponent(q)}` : null);
  const d = state.data;

  return (
    <>
      <h1 className="page-title">Search</h1>
      <SearchBox big initial={q} autoFocus={!q} />
      {q.length > 0 && q.length < 2 && <p className="status">Type at least two letters.</p>}
      {q.length >= 2 && !d && <Status state={state} />}
      {d && (
        <>
          {d.emcees.length === 0 && d.battles.length === 0 && (
            <p className="status">Nothing matches "{q}". Check the spelling, or try part of the name.</p>
          )}
          {d.emcees.length > 0 && (
            <section>
              <h2 className="section-title">Emcees</h2>
              <ul className="elist">
                {d.emcees.map((e) => (
                  <li key={e.slug}>
                    <Link to={`/emcees/${e.slug}`} className="elist-name">{e.name}</Link>
                    <span className="elist-meta">{n(e.battles)} {e.battles === 1 ? 'battle' : 'battles'}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {d.battles.length > 0 && (
            <section>
              <h2 className="section-title">Battles</h2>
              <ul className="blist">{d.battles.map((b) => <BattleRow key={b.id} battle={b} />)}</ul>
              <Link to={`/battles?q=${encodeURIComponent(q)}`} className="more">All battles matching "{q}"</Link>
            </section>
          )}
        </>
      )}
    </>
  );
}
