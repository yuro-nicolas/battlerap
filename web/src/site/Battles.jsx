import { useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { BattleCard, Chips, MultiSelect, Pager, Status, n, useApi, useTitle } from './shared.jsx';

export default function Battles() {
  useTitle('Battles');
  const [params, setParams] = useSearchParams();
  const page = Number(params.get('page')) || 1;
  // Several leagues and years can be picked: ?league=fliptop,sunugan&year=2023,2024
  const list = (key) => (params.get(key) || '').split(',').filter(Boolean);
  const league = params.get('league') || '';
  const yr = params.get('year') || '';
  const leaguesOn = list('league');
  const yearsOn = list('year');
  const q = params.get('q') || '';
  const sort = params.get('sort') === 'views' ? 'views' : '';
  const qs = new URLSearchParams({ page, ...(league && { league }), ...(yr && { year: yr }), ...(q && { q }), ...(sort && { sort }) });
  const state = useApi(`/battles?${qs}`);
  const leagues = useApi('/leagues');

  const set = (key, value) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    if (key !== 'page') next.delete('page');
    setParams(next);
  };
  const d = state.data;
  // Keep the year list while results reload, so the picker doesn't empty under your finger.
  const years = useRef([]);
  if (d?.years?.length) years.current = d.years;

  return (
    <div className="stack narrow-top">
      <header className="page-head">
        <h1 className="page-title">Battles</h1>
        {d && <p className="count-line">{n(d.total)} {d.total === 1 ? 'battle' : 'battles'}{q && <> matching "{q}"</>}</p>}
      </header>

      <div className="filterbar">
        <Chips
          label="League"
          multiple
          value={leaguesOn}
          onChange={(v) => set('league', v.join(','))}
          options={[{ value: '', label: 'All leagues' }, ...(leagues.data || []).map((l) => ({ value: l.slug, label: l.name }))]}
        />
        <div className="filter-row">
          <select value={sort} onChange={(e) => set('sort', e.target.value)} aria-label="Order">
            <option value="">Newest first</option>
            <option value="views">Most viewed</option>
          </select>
          <MultiSelect label="Year" none="Any year" value={yearsOn}
            onChange={(v) => set('year', [...v].sort((a, b) => b - a).join(','))}
            options={years.current.map((y) => ({ value: String(y), label: String(y) }))} />
          <form className="inline-search" onSubmit={(e) => { e.preventDefault(); set('q', new FormData(e.currentTarget).get('q').trim()); }}>
            <input name="q" type="search" defaultValue={q} key={q} placeholder="Filter by emcee" aria-label="Filter by emcee or title" />
          </form>
          {(league || yr || q) && <button type="button" className="clear" onClick={() => setParams({})}>Clear filters</button>}
        </div>
      </div>

      {!d ? <Status state={state} /> : (
        <>
          {d.items.length === 0 ? (
            <p className="status">No battles match. Try another name or clear the filters.</p>
          ) : (
            <div className="grid">{d.items.map((b) => <BattleCard key={b.id} battle={b} />)}</div>
          )}
          <Pager page={d.page} total={d.total} pageSize={d.pageSize} onPage={(p) => set('page', String(p))} />
        </>
      )}
    </div>
  );
}
