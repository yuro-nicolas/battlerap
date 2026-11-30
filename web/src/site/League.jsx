import { useParams, useSearchParams } from 'react-router-dom';
import { BattleCard, EmceeCard, Pager, Rail, Status, n, useApi, useTitle, year } from './shared.jsx';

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
    <div className="stack narrow-top">
      <header className="page-head">
        <h1 className="page-title">{l.name}</h1>
        <p className="count-line">{n(l.battles)} battles and {n(l.emcees)} emcees{l.first ? `, ${year(l.first)} to ${year(l.last)}` : ''}</p>
      </header>
      <Rail title={`Most battles in ${l.name}`}>
        {l.topEmcees.map((e, i) => <EmceeCard key={e.slug} emcee={e} rank={i < 10 ? i + 1 : undefined} />)}
      </Rail>
      <section>
        <h2 className="section-title">All battles</h2>
        {b ? (
          <>
            <div className="grid">{b.items.map((x) => <BattleCard key={x.id} battle={x} showLeague={false} />)}</div>
            <Pager page={b.page} total={b.total} pageSize={b.pageSize} onPage={(p) => setParams({ page: String(p) })} />
          </>
        ) : <Status state={battles} />}
      </section>
    </div>
  );
}
