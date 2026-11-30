import { Link, useParams, useSearchParams } from 'react-router-dom';
import { BattleCard, Pager, Rail, Status, Thumb, n, useApi, useTitle, year } from './shared.jsx';

function initials(name) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
}

/** A champion in the tournament row: their latest battle as the picture, the year as the big number. */
function ChampionCard({ champ, titles }) {
  const body = (
    <>
      <span className="year-mark" aria-hidden="true">{champ.year}</span>
      <span className="ecard-media">
        <Thumb videoId={champ.cover?.youtube_video_id} src={champ.cover?.thumbnail_url} label={champ.champion_name} />
        {titles > 1 && <span className="titles">{titles}× champion</span>}
        <span className="ecard-name">{champ.champion_name}</span>
      </span>
      <span className="card-meta">
        <span>{champ.year} champion{champ.runner_up_name ? `, beat ${champ.runner_up_name}` : ''}</span>
      </span>
    </>
  );
  const label = `${champ.year} champion ${champ.champion_name}`;
  return champ.champion_slug
    ? <Link to={`/emcees/${champ.champion_slug}`} className="ecard champ" aria-label={label}>{body}</Link>
    : <div className="ecard champ" aria-label={label}>{body}</div>;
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
          <Rail title={`${tournament} champions`}>
            {l.champions.map((c) => <ChampionCard key={c.year} champ={c} titles={titles[c.champion_name]} />)}
          </Rail>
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
