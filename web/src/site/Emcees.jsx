import { useSearchParams } from 'react-router-dom';
import { Chips, EmceeCard, Pager, Status, n, useApi, useTitle } from './shared.jsx';

export default function Emcees() {
  useTitle('Emcees');
  const [params, setParams] = useSearchParams();
  const page = Number(params.get('page')) || 1;
  const sort = ['name', 'views'].includes(params.get('sort')) ? params.get('sort') : 'battles';
  const q = params.get('q') || '';
  const state = useApi(`/emcees?${new URLSearchParams({ page, sort, ...(q && { q }) })}`);
  const set = (key, value) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    if (key !== 'page') next.delete('page');
    setParams(next);
  };
  const d = state.data;

  return (
    <div className="stack narrow-top">
      <header className="page-head">
        <h1 className="page-title">Emcees</h1>
        {d && <p className="count-line">{n(d.total)} {d.total === 1 ? 'emcee' : 'emcees'}</p>}
      </header>
      <div className="filterbar">
        <div className="filter-row">
          <Chips
            label="Sort"
            value={sort}
            onChange={(v) => set('sort', v === 'battles' ? '' : v)}
            options={[{ value: 'battles', label: 'Most battles' }, { value: 'views', label: 'Most views' }, { value: 'name', label: 'A to Z' }]}
          />
          <form className="inline-search" onSubmit={(e) => { e.preventDefault(); set('q', new FormData(e.currentTarget).get('q').trim()); }}>
            <input name="q" type="search" defaultValue={q} key={q} placeholder="Find an emcee" aria-label="Find an emcee" />
          </form>
        </div>
      </div>
      {!d ? <Status state={state} /> : (
        <>
          {d.items.length === 0 && <p className="status">No emcee goes by that name yet.</p>}
          <div className="grid emcees">{d.items.map((e) => <EmceeCard key={e.slug} emcee={e} emphasis={sort === 'views' ? 'views' : 'battles'} />)}</div>
          <Pager page={d.page} total={d.total} pageSize={d.pageSize} onPage={(p) => set('page', String(p))} />
        </>
      )}
    </div>
  );
}
