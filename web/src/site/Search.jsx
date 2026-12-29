import { Link, useSearchParams } from 'react-router-dom';
import { BattleCard, Chips, EmceeCard, Status, useApi, useFilters, useTitle } from './shared.jsx';
import { roundName } from './Transcript.jsx';
import { SearchBox } from './Layout.jsx';

export default function Search() {
  const [params] = useSearchParams();
  const q = params.get('q') || '';
  useTitle(q ? `Search: ${q}` : 'Search');
  const state = useApi(q.length >= 2 ? `/search?q=${encodeURIComponent(q)}` : null);
  const said = useApi(q.length >= 3 ? `/lines?q=${encodeURIComponent(q)}` : null).data?.items ?? [];
  const d = state.data;
  const { pick, choose } = useFilters();
  const show = pick('show'); // emcees, battles, or both
  const want = (k) => !show.length || show.includes(k);

  return (
    <div className="stack narrow-top">
      <header className="page-head"><h1 className="page-title">Search</h1></header>
      <SearchBox big initial={q} autoFocus={!q} />
      {q.length > 0 && q.length < 2 && <p className="status">Type at least two letters.</p>}
      {q.length >= 2 && !d && <Status state={state} />}
      {d && d.emcees.length === 0 && d.battles.length === 0 && said.length === 0 && (
        <p className="status">Nothing matches "{q}". Check the spelling, or try part of the name.</p>
      )}
      {d && d.emcees.length > 0 && d.battles.length > 0 && (
        <Chips label="Show" multiple value={show} onChange={(v) => choose('show', v)}
          options={[{ value: '', label: 'Everything' }, { value: 'emcees', label: `Emcees (${d.emcees.length})` }, { value: 'battles', label: `Battles (${d.battles.length})` }]} />
      )}
      {d?.fuzzy && <p className="status">Nothing spelled exactly “{q}”. These are the closest names.</p>}
      {d?.emcees.length > 0 && want('emcees') && (
        <section>
          <h2 className="section-title">{d.fuzzy ? 'Did you mean' : 'Emcees'}</h2>
          <div className="grid emcees">{d.emcees.map((e) => <EmceeCard key={e.slug} emcee={e} />)}</div>
        </section>
      )}
      {d?.battles.length > 0 && want('battles') && (
        <section>
          <h2 className="section-title">{d.fuzzy ? `Battles with ${d.emcees.length === 1 ? d.emcees[0].name : 'these emcees'}` : 'Battles'}</h2>
          <div className="grid">{d.battles.map((b) => <BattleCard key={b.id} battle={b} />)}</div>
          {!d.fuzzy && <Link to={`/battles?q=${encodeURIComponent(q)}`} className="more">All battles matching "{q}"</Link>}
        </section>
      )}
      {q.length >= 3 && said.length > 0 && !show.length && (
        <section>
          <h2 className="section-title">Said in a battle</h2>
          <ul className="line-hits">
            {said.map((l) => <li key={l.id}><Link to={`/battles/${l.battle_id}?t=${l.at}`}><strong>{l.text}</strong><span>{l.speaker}, {roundName(l.round)}, {l.title}</span></Link></li>)}
          </ul>
        </section>
      )}
    </div>
  );
}
