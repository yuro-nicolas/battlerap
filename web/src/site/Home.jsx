import { Link } from 'react-router-dom';
import { BattleRow, BigMatchup, Status, fmtDate, n, useApi, useTitle } from './shared.jsx';
import { SearchBox } from './Layout.jsx';

export default function Home() {
  useTitle(null);
  const state = useApi('/home');
  const d = state.data;
  if (!d) return <Status state={state} />;
  const [latest, ...rest] = d.latest;

  return (
    <>
      {latest && (
        <section className="hero">
          <p className="hero-kicker">
            Latest battle, {latest.league ? <Link to={`/leagues/${latest.league_slug}`}>{latest.league}</Link> : 'unknown league'}, {fmtDate(latest.battle_date)}
          </p>
          <BigMatchup battle={latest} as="h2" />
          <Link to={`/battles/${latest.id}`} className="hero-watch">Watch the battle</Link>
        </section>
      )}

      <section className="home-search">
        <SearchBox big />
        <p className="tally">
          {n(d.stats.battles)} battles and {n(d.stats.emcees)} emcees from {n(d.stats.leagues)} leagues on record.
        </p>
      </section>

      <div className="home-cols">
        <section>
          <h2 className="section-title">Recent battles</h2>
          <ul className="blist">
            {rest.map((b) => <BattleRow key={b.id} battle={b} />)}
          </ul>
          <Link to="/battles" className="more">All battles</Link>
        </section>

        <section>
          <h2 className="section-title">Most battles</h2>
          <ol className="ranked">
            {d.topEmcees.map((e) => (
              <li key={e.slug}>
                <Link to={`/emcees/${e.slug}`}>{e.name}</Link>
                <span className="ranked-n">{n(e.battles)}</span>
              </li>
            ))}
          </ol>
          <Link to="/emcees" className="more">All emcees</Link>
        </section>
      </div>

      <section>
        <h2 className="section-title">Leagues</h2>
        <ul className="league-strip">
          {d.leagues.map((l) => (
            <li key={l.slug}>
              <Link to={`/leagues/${l.slug}`}>
                <span className="league-strip-name">{l.name}</span>
                <span className="league-strip-n">{n(l.battles)} battles</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
