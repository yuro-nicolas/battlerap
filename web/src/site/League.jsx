import { Link, useParams, useSearchParams } from 'react-router-dom';
import { BattleCard, Pager, Status, Thumb, n, useApi, useTitle, year } from './shared.jsx';

function Name({ name, slug }) {
  if (!name) return <span className="muted">Not recorded</span>;
  return slug ? <Link to={`/emcees/${slug}`}>{name}</Link> : <span>{name}</span>;
}

function initials(name) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
}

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
  const tournament = l.tournament_name || 'Tournament';
  const [latestChamp] = l.champions;

  // Count titles so multiple-time champions get noted.
  const titles = {};
  for (const c of l.champions) titles[c.champion_name] = (titles[c.champion_name] ?? 0) + 1;

  return (
    <article>
      <header className="banner">
        <div className="banner-bg" aria-hidden="true">
          {l.banner_url
            ? <img className="thumb" src={l.banner_url} alt="" />
            : <Thumb videoId={l.cover?.youtube_video_id} src={l.cover?.thumbnail_url} size="max" label="" />}
        </div>
        <div className="banner-body">
          <h1 className="banner-name">{l.name}</h1>
          <p className="meta-pills">
            {l.founded_year && <span className="pill">Founded {l.founded_year}</span>}
            <span className="pill">{n(l.battles)} battles</span>
            <span className="pill">{n(l.emcees)} emcees</span>
            {l.first && <span className="pill">On record since {year(l.first)}</span>}
          </p>
        </div>
      </header>

      <div className="stack">
        {l.description && (
          <section className="about">
            {l.description.split(/\n\s*\n/).map((para, i) => <p key={i}>{para}</p>)}
          </section>
        )}

        {l.people.length > 0 && (
          <section>
            <h2 className="section-title">The people behind {l.name}</h2>
            <ul className="people">
              {l.people.map((p) => {
                const body = (
                  <>
                    <span className="person-photo">
                      {p.photo_url ? <img src={p.photo_url} alt="" loading="lazy" /> : <span aria-hidden="true">{initials(p.name)}</span>}
                    </span>
                    <span className="person-name">{p.name}</span>
                    {p.role && <span className="person-role">{p.role}</span>}
                  </>
                );
                return (
                  <li key={p.name}>
                    {p.emcee_slug ? <Link to={`/emcees/${p.emcee_slug}`} className="person">{body}</Link> : <div className="person">{body}</div>}
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {l.champions.length > 0 && (
          <section className="champions">
            <h2 className="section-title">{tournament} champions</h2>
            <div className="champions-body">
            {latestChamp && (
              <p className="reigning">
                <span className="reigning-label">{latestChamp.year} champion</span>
                <span className="reigning-name"><Name name={latestChamp.champion_name} slug={latestChamp.champion_slug} /></span>
                {latestChamp.runner_up_name && (
                  <span className="reigning-runner">beat <Name name={latestChamp.runner_up_name} slug={latestChamp.runner_up_slug} /> in the final</span>
                )}
              </p>
            )}
            <table className="champ-table">
              <thead>
                <tr><th scope="col">Year</th><th scope="col">Champion</th><th scope="col">Runner-up</th></tr>
              </thead>
              <tbody>
                {l.champions.map((c) => (
                  <tr key={c.year}>
                    <td className="champ-year">{c.year}</td>
                    <td className="champ-name">
                      <Name name={c.champion_name} slug={c.champion_slug} />
                      {titles[c.champion_name] > 1 && <span className="titles">{titles[c.champion_name]}× champion</span>}
                    </td>
                    <td className="champ-runner"><Name name={c.runner_up_name} slug={c.runner_up_slug} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </section>
        )}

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
    </article>
  );
}
