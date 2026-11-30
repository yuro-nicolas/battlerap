import { Link, useSearchParams } from 'react-router-dom';
import { Pager, Status, n, useApi, useTitle, year } from './shared.jsx';

export default function Emcees() {
  useTitle('Emcees');
  const [params, setParams] = useSearchParams();
  const page = Number(params.get('page')) || 1;
  const sort = params.get('sort') === 'name' ? 'name' : 'battles';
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
    <>
      <h1 className="page-title">Emcees</h1>
      <form className="filters" onSubmit={(e) => { e.preventDefault(); set('q', new FormData(e.currentTarget).get('q').trim()); }}>
        <label className="grow">
          Name
          <input name="q" type="search" defaultValue={q} key={q} placeholder="Type a name" />
        </label>
        <label>
          Sort by
          <select value={sort} onChange={(e) => set('sort', e.target.value === 'name' ? 'name' : '')}>
            <option value="battles">Most battles</option>
            <option value="name">Name</option>
          </select>
        </label>
      </form>
      {!d ? <Status state={state} /> : (
        <>
          <p className="count-line">{n(d.total)} {d.total === 1 ? 'emcee' : 'emcees'}</p>
          {d.items.length === 0 && <p className="status">No emcee goes by that name yet.</p>}
          <ul className="elist">
            {d.items.map((e) => (
              <li key={e.slug}>
                <Link to={`/emcees/${e.slug}`} className="elist-name">{e.name}</Link>
                <span className="elist-meta">{n(e.battles)} {e.battles === 1 ? 'battle' : 'battles'}, last in {year(e.last_battle)}</span>
              </li>
            ))}
          </ul>
          <Pager page={d.page} total={d.total} pageSize={d.pageSize} onPage={(p) => set('page', String(p))} />
        </>
      )}
    </>
  );
}
