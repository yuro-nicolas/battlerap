import { Link, useParams, useSearchParams } from 'react-router-dom';
import { BattleCard, Status, Thumb, compact, n, useApi, useTitle, year } from './shared.jsx';

export default function Emcee() {
  const { slug } = useParams();
  const state = useApi(`/emcees/${slug}`);
  const [params, setParams] = useSearchParams();
  const leagueFilter = params.get('league') || '';
  const setLeague = (v) => {
    const next = new URLSearchParams(params);
    if (v) next.set('league', v); else next.delete('league');
    setParams(next, { replace: true, preventScrollReset: true });
  };
  const e = state.data;
  useTitle(e?.name);
  if (!e) return <Status state={state} notFound="No emcee by that name is in the archive." />;

  const { stats } = e;
  const span = stats.first && stats.last
    ? (year(stats.first) === year(stats.last) ? year(stats.first) : `${year(stats.first)} to ${year(stats.last)}`)
    : null;
  const latest = e.battles[0];

  const shown = leagueFilter ? e.battles.filter((b) => b.league_slug === leagueFilter) : e.battles;
  // Record follows the league filter. One-on-one battles with a known result only.
  const counted = shown.filter((b) => b.result && b.format === '1v1');
  const wins = counted.filter((b) => b.result === 'W').length;
  const record = counted.length ? { wins, losses: counted.length - wins } : null;
  const byYear = [];
  for (const b of shown) {
    const y = year(b.battle_date) || 'Undated';
    if (byYear.at(-1)?.year !== y) byYear.push({ year: y, battles: [] });
    byYear.at(-1).battles.push(b);
  }

  return (
    <article>
      <header className="profile">
        <div className="profile-bg" aria-hidden="true">
          {latest && <Thumb videoId={latest.youtube_video_id} src={latest.thumbnail_url} size="max" label="" />}
        </div>
        <div className="profile-body">
          <h1 className="profile-name">{e.name}</h1>
          {e.aliases?.length > 0 && <p className="aliases">Also written as {e.aliases.join(', ')}</p>}
          <p className="fix-links">
            <Link to={`/compare?a=${e.slug}${e.opponents[0] ? `&b=${e.opponents[0].slug}` : ''}`}>Compare with another emcee</Link>
            <Link to={`/submit?type=name&emcee=${e.slug}`}>Fix this name</Link>
          </p>
          <dl className="facts">
            <div><dt>Battles</dt><dd>{n(stats.battles)}</dd></div>
            {span && <div><dt>Active</dt><dd>{span}</dd></div>}
            {stats.views > 0 && <div><dt>Total views</dt><dd title={`${n(stats.views)} views`}>{compact(stats.views)}</dd></div>}
            {record && (
              <div className="record" title="One-on-one battles with a known result. Royal Rumbles and Dos por Dos don't count.">
                <dt>Record</dt>
                <dd><span className="w">{record.wins}</span><span className="dash">–</span><span className="l">{record.losses}</span></dd>
              </div>
            )}
          </dl>
          {stats.leagues.length > 1 ? (
            <div className="meta-pills" role="group" aria-label="Show battles from">
              <button type="button" className={!leagueFilter ? 'pill on' : 'pill'} aria-pressed={!leagueFilter} onClick={() => setLeague('')}>
                All leagues <span>{n(stats.battles)}</span>
              </button>
              {stats.leagues.map((l) => (
                <button key={l.slug} type="button" className={leagueFilter === l.slug ? 'pill on' : 'pill'} aria-pressed={leagueFilter === l.slug} onClick={() => setLeague(leagueFilter === l.slug ? '' : l.slug)}>
                  {l.name} <span>{n(l.battles)}</span>
                </button>
              ))}
            </div>
          ) : (
            <p className="meta-pills">
              {stats.leagues.map((l) => <span key={l.slug} className="pill">{l.name} <span>{n(l.battles)}</span></span>)}
            </p>
          )}
        </div>
      </header>

      <div className="stack">
        {e.opponents.length > 0 && (
          <section>
            <h2 className="section-title">Faced most</h2>
            <p className="meta-pills">
              {e.opponents.map((o) => (
                <Link key={o.slug} className="pill" to={`/emcees/${o.slug}`}>{o.name} <span>{o.times}×</span></Link>
              ))}
            </p>
          </section>
        )}

        <section>
          <h2 className="section-title">
            Battle history{leagueFilter && <span className="filter-note"> in {stats.leagues.find((l) => l.slug === leagueFilter)?.name}</span>}
          </h2>
          {shown.length === 0 && <p className="status">No battles in this league.</p>}
          {byYear.map((g) => (
            <div key={g.year} className="year-block">
              <h3 className="year">{g.year}</h3>
              <div className="grid">
                {g.battles.map((b) => <BattleCard key={b.id} battle={b} focus={e.slug} showLeague={stats.leagues.length > 1 && !leagueFilter} />)}
              </div>
            </div>
          ))}
        </section>
      </div>
    </article>
  );
}
