import { Link, useParams } from 'react-router-dom';
import { BattleCard, Status, Thumb, n, useApi, useTitle, year } from './shared.jsx';

export default function Emcee() {
  const { slug } = useParams();
  const state = useApi(`/emcees/${slug}`);
  const e = state.data;
  useTitle(e?.name);
  if (!e) return <Status state={state} notFound="No emcee by that name is in the archive." />;

  const { stats } = e;
  const span = stats.first && stats.last
    ? (year(stats.first) === year(stats.last) ? year(stats.first) : `${year(stats.first)} to ${year(stats.last)}`)
    : null;
  const latest = e.battles[0];

  const byYear = [];
  for (const b of e.battles) {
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
          <dl className="facts">
            <div><dt>Battles</dt><dd>{n(stats.battles)}</dd></div>
            {span && <div><dt>Active</dt><dd>{span}</dd></div>}
            {stats.record && <div><dt>Recorded results</dt><dd>{stats.record.wins} won, {stats.record.losses} lost</dd></div>}
          </dl>
          <p className="meta-pills">
            {stats.leagues.map((l) => (
              <Link key={l.slug} className="pill" to={`/leagues/${l.slug}`}>{l.name} <span>{n(l.battles)}</span></Link>
            ))}
          </p>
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
          <h2 className="section-title">Battle history</h2>
          {byYear.map((g) => (
            <div key={g.year} className="year-block">
              <h3 className="year">{g.year}</h3>
              <div className="grid">
                {g.battles.map((b) => <BattleCard key={b.id} battle={b} focus={e.slug} showLeague={stats.leagues.length > 1} />)}
              </div>
            </div>
          ))}
        </section>
      </div>
    </article>
  );
}
