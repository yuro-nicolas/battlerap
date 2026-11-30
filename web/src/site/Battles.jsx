import { useSearchParams } from 'react-router-dom';
import { BattleRow, Pager, Status, n, useApi, useTitle } from './shared.jsx';

export default function Battles() {
  useTitle('Battles');
  const [params, setParams] = useSearchParams();
  const page = Number(params.get('page')) || 1;
  const league = params.get('league') || '';
  const yr = params.get('year') || '';
  const q = params.get('q') || '';
  const qs = new URLSearchParams({ page, ...(league && { league }), ...(yr && { year: yr }), ...(q && { q }) });
  const state = useApi(`/battles?${qs}`);
  const leagues = useApi('/leagues');

  const set = (key, value) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    if (key !== 'page') next.delete('page');
    setParams(next);
  };

  const d = state.data;
  return (
    <>
      <h1 className="page-title">Battles</h1>
      <form className="filters" onSubmit={(e) => { e.preventDefault(); set('q', new FormData(e.currentTarget).get('q').trim()); }}>
        <label>
          League
          <select value={league} onChange={(e) => set('league', e.target.value)}>
            <option value="">All</option>
            {(leagues.data || []).map((l) => <option key={l.slug} value={l.slug}>{l.name}</option>)}
          </select>
        </label>
        <label>
          Year
          <select value={yr} onChange={(e) => set('year', e.target.value)}>
            <option value="">All</option>
            {(d?.years || []).map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </label>
        <label className="grow">
          Emcee or title
          <input name="q" type="search" defaultValue={q} key={q} placeholder="Type a name" />
        </label>
      </form>

      {!d ? <Status state={state} /> : (
        <>
          <p className="count-line">{n(d.total)} {d.total === 1 ? 'battle' : 'battles'}</p>
          {d.items.length === 0 ? (
            <p className="status">No battles match. Try another name or clear the filters.</p>
          ) : (
            <ul className="blist">{d.items.map((b) => <BattleRow key={b.id} battle={b} />)}</ul>
          )}
          <Pager page={d.page} total={d.total} pageSize={d.pageSize} onPage={(p) => set('page', String(p))} />
        </>
      )}
    </>
  );
}
