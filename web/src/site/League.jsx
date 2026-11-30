import { Link, useParams, useSearchParams } from 'react-router-dom';
import { BattleCard, Pager, Rail, Status, Thumb, n, useApi, useTitle, year } from './shared.jsx';

/** A champion in a tournament row: their latest battle as the picture, the year as the big number. */
function ChampionCard({ champ, titles }) {
  const solo = champ.members.length === 1 ? champ.members[0] : null;
  const names = champ.members.map((m, i) => (
    <span key={m.name}>
      {i > 0 && <span className="amp"> &amp; </span>}
      {!solo && m.slug ? <Link to={`/emcees/${m.slug}`}>{m.name}</Link> : m.name}
    </span>
  ));
  const body = (
    <>
      <span className="year-mark" aria-hidden="true">{champ.year}</span>
      <span className="ecard-media">
        <Thumb videoId={champ.cover?.youtube_video_id} src={champ.cover?.thumbnail_url} label={champ.champion_name} />
        {titles > 1 && <span className="titles">{titles}× champion</span>}
        <span className="ecard-name">
          {champ.event && <span className="ecard-event">{champ.event}</span>}
          {names}
        </span>
      </span>
    </>
  );
  const label = `${champ.event || champ.year} champion: ${champ.champion_name}`;
  return solo?.slug
    ? <Link to={`/emcees/${solo.slug}`} className="ecard champ" aria-label={label}>{body}</Link>
    : <div className="ecard champ" aria-label={label}>{body}</div>;
}

const railTitle = (series) => (/champions?$/i.test(series) ? series : `${series} champions`);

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

        {l.champions.map((group) => {
          // Count titles within the tournament so multiple-time champions get noted.
          const titles = {};
          for (const c of group.items) titles[c.champion_name] = (titles[c.champion_name] ?? 0) + 1;
          return (
            <Rail key={group.series} title={railTitle(group.series)}>
              {group.items.map((c) => (
                <ChampionCard key={`${c.year}-${c.event ?? ''}-${c.champion_name}`} champ={c} titles={titles[c.champion_name]} />
              ))}
            </Rail>
          );
        })}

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
