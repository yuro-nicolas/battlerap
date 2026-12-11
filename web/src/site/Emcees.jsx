import { useSearchParams } from 'react-router-dom';
import { Chips, ClearFilters, EmceeCard, FilterGroup, Pager, Status, n, useApi, useTitle } from './shared.jsx';

export default function Emcees() {
  useTitle('Emcees');
  const [params, setParams] = useSearchParams();
  const page = Number(params.get('page')) || 1;
  const sort = ['name', 'views'].includes(params.get('sort')) ? params.get('sort') : 'battles';
  const natural = sort === 'name' ? 'asc' : 'desc';
  const dir = ['asc', 'desc'].includes(params.get('dir')) ? params.get('dir') : natural;
  const dirLabel = sort === 'name'
    ? (dir === 'asc' ? 'A to Z' : 'Z to A')
    : (dir === 'desc' ? 'High to low' : 'Low to high');
  const q = params.get('q') || '';
  const leaguesOn = (params.get('league') || '').split(',').filter(Boolean);
  const leagues = useApi('/leagues');
  const state = useApi(`/emcees?${new URLSearchParams({ page, sort, dir, ...(q && { q }), ...(leaguesOn.length && { league: leaguesOn.join(',') }) })}`);
  const set = (key, value) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    if (key !== 'page') next.delete('page');
    if (key === 'sort') next.delete('dir'); // a new sort starts in its natural direction
    setParams(next);
  };
  const flip = () => {
    const next = new URLSearchParams(params);
    const flipped = dir === 'asc' ? 'desc' : 'asc';
    if (flipped === natural) next.delete('dir'); else next.set('dir', flipped);
    next.delete('page');
    setParams(next);
  };
  const d = state.data;

  return (
    <div className="stack narrow-top">
      <header className="page-head">
        <h1 className="page-title">Emcees</h1>
        {d && <p className="count-line">{n(d.total)} {d.total === 1 ? 'emcee' : 'emcees'}{leaguesOn.length > 0 && ', counting battles in the picked leagues'}</p>}
      </header>
      <div className="filterbar">
        <FilterGroup label="League">
          <Chips
            label="League"
            multiple
            value={leaguesOn}
            onChange={(v) => set('league', v.join(','))}
            options={[{ value: '', label: 'All leagues' }, ...(leagues.data || []).map((l) => ({ value: l.slug, label: l.name }))]}
          />
        </FilterGroup>
        <div className="filter-row">
          <FilterGroup label="Emcee">
            <form className="inline-search" onSubmit={(e) => { e.preventDefault(); set('q', new FormData(e.currentTarget).get('q').trim()); }}>
              <input name="q" type="search" defaultValue={q} key={q} placeholder="Find an emcee" aria-label="Find an emcee" />
            </form>
          </FilterGroup>
          <FilterGroup label="Sort by">
            <Chips
              label="Sort by"
              value={sort}
              onChange={(v) => set('sort', v === 'battles' ? '' : v)}
              options={[{ value: 'battles', label: 'Battles' }, { value: 'views', label: 'Views' }, { value: 'name', label: 'Name' }]}
            />
            <button type="button" className="chip dir" onClick={flip} aria-label={`Order: ${dirLabel}. Click to reverse`}>
              <svg viewBox="0 0 24 24" aria-hidden="true" className={dir === 'asc' ? 'up' : ''}><path d="M12 5v14M6 13l6 6 6-6" /></svg>
              {dirLabel}
            </button>
          </FilterGroup>
          {(leaguesOn.length > 0 || q) && <ClearFilters onClick={() => setParams({})} />}
        </div>
      </div>
      {!d ? <Status state={state} /> : (
        <>
          {d.items.length === 0 && <p className="status">{leaguesOn.length && !q ? 'No emcees in these leagues yet.' : 'No emcee goes by that name yet.'}</p>}
          <div className="grid emcees">{d.items.map((e) => <EmceeCard key={e.slug} emcee={e} emphasis={sort === 'views' ? 'views' : 'battles'} />)}</div>
          <Pager page={d.page} total={d.total} pageSize={d.pageSize} onPage={(p) => set('page', String(p))} />
        </>
      )}
    </div>
  );
}
