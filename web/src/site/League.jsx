import { Link, useParams, useSearchParams } from 'react-router-dom';
import { BattleRow, Pager, Status, n, useApi, useTitle, year } from './shared.jsx';

export default function League() {
  const { slug } = useParams();
  const [params, setParams] = useSearchParams();
  const page = Number(params.get('page')) || 1;
  const league = useApi(`/leagues/${slug}`);
  const battles = useApi(`/battles?league=${encodeURIComponent(slug)}&page=${page}`);
  const l = league.data;
  useTitle(l?.name);
  if (!l) return <Status state={league} notFound="That league isn't in the archive." />;
  const b = battles.data;

  return (
    <article>
      <h1 className="page-title">{l.name}</h1>
      <p className="lede">
        {n(l.battles)} battles and {n(l.emcees)} emcees{l.first ? `, ${year(l.first)} to ${year(l.last)}` : ''}.
      </p>
      <div className="home-cols">
        <section>
          <h2 className="section-title">Battles</h2>
          {b ? (
            <>
              <ul className="blist">{b.items.map((x) => <BattleRow key={x.id} battle={x} showLeague={false} />)}</ul>
              <Pager page={b.page} total={b.total} pageSize={b.pageSize} onPage={(p) => setParams({ page: String(p) })} />
            </>
          ) : <Status state={battles} />}
        </section>
        <section>
          <h2 className="section-title">Most battles here</h2>
          <ol className="ranked">
            {l.topEmcees.map((e) => (
              <li key={e.slug}>
                <Link to={`/emcees/${e.slug}`}>{e.name}</Link>
                <span className="ranked-n">{n(e.battles)}</span>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </article>
  );
}
