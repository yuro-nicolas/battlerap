import { Link, useParams } from 'react-router-dom';
import { BattleRow, Status, n, useApi, useTitle, year } from './shared.jsx';

function listWords(items) {
  if (items.length <= 1) return items;
  return items.flatMap((item, i) => {
    if (i === 0) return [item];
    return [i === items.length - 1 ? (items.length > 2 ? ', and ' : ' and ') : ', ', item];
  });
}

export default function Emcee() {
  const { slug } = useParams();
  const state = useApi(`/emcees/${slug}`);
  const e = state.data;
  useTitle(e?.name);
  if (!e) return <Status state={state} notFound="No emcee by that name is in the archive." />;

  const { stats } = e;
  const span = stats.first && stats.last
    ? (year(stats.first) === year(stats.last) ? `in ${year(stats.first)}` : `from ${year(stats.first)} to ${year(stats.last)}`)
    : '';
  const leagueLinks = stats.leagues.map((l) => <Link key={l.slug} to={`/leagues/${l.slug}`}>{l.name}</Link>);

  // Group the history by year, newest first.
  const byYear = [];
  for (const b of e.battles) {
    const y = year(b.battle_date) || 'Undated';
    if (byYear.at(-1)?.year !== y) byYear.push({ year: y, battles: [] });
    byYear.at(-1).battles.push(b);
  }

  return (
    <article className="emcee">
      <h1 className="emcee-name">{e.name}</h1>
      {e.aliases?.length > 0 && <p className="aliases">Also written as {e.aliases.join(', ')}</p>}
      <p className="emcee-summary">
        {n(stats.battles)} {stats.battles === 1 ? 'battle' : 'battles'} in {listWords(leagueLinks)} {span}.
        {stats.record && <> Recorded results: {stats.record.wins} won, {stats.record.losses} lost.</>}
      </p>

      {e.opponents.length > 0 && (
        <p className="emcee-rivals">
          Faced most:{' '}
          {listWords(e.opponents.map((o) => (
            <span key={o.slug}><Link to={`/emcees/${o.slug}`}>{o.name}</Link> ({o.times} times)</span>
          )))}
        </p>
      )}

      <section className="history">
        <h2 className="section-title">Battle history</h2>
        {byYear.map((g) => (
          <div key={g.year} className="year-group">
            <h3 className="year">{g.year}</h3>
            <ul className="blist">
              {g.battles.map((b) => <BattleRow key={b.id} battle={b} focus={e.slug} showLeague={stats.leagues.length > 1} />)}
            </ul>
          </div>
        ))}
      </section>
    </article>
  );
}
