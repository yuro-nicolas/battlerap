import { Link } from 'react-router-dom';
import { EventCard } from './Events.jsx';
import { BattleCard, BigMatchup, EmceeCard, Rail, Status, Thumb, compact, fmtDate, matchupText, n, useApi, useTitle } from './shared.jsx';

export default function Home() {
  useTitle(null);
  const state = useApi('/home');
  const d = state.data;
  if (!d) return <Status state={state} />;
  const [featured, ...latest] = d.latest;

  return (
    <>
      {featured && (
        <section className="hero">
          <div className="hero-bg" aria-hidden="true">
            <Thumb videoId={featured.youtube_video_id} src={featured.thumbnail_url} size="max" label="" />
          </div>
          <div className="hero-body">
            <p className="hero-tag">
              New from {featured.league ? <Link to={`/leagues/${featured.league_slug}`}>{featured.league}</Link> : 'the archive'}
              <span className="hero-date">{fmtDate(featured.battle_date)}</span>
            </p>
            <BigMatchup battle={featured} as="h1" size="hero" linked={false} />
            <div className="hero-actions">
              <Link to={`/battles/${featured.id}`} className="btn primary" aria-label={`Watch ${matchupText(featured)}`}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4v16l13-8z" /></svg>
                Watch
              </Link>
              {featured.sides[0]?.members[0] && (
                <Link to={`/emcees/${featured.sides[0].members[0].slug}`} className="btn ghost">
                  {featured.sides[0].members[0].name}'s battles
                </Link>
              )}
            </div>
          </div>
        </section>
      )}

      <div className="stack">
        {d.events?.length > 0 && (
          <Rail title="Coming up" to="/events" linkLabel="All events" className="events-rail">
            {d.events.map((e) => <EventCard key={e.slug} event={e} />)}
          </Rail>
        )}

        {d.trending?.length >= 3 && (
          <Rail title="Trending this week" to="/battles?sort=views" linkLabel="Most viewed">
            {d.trending.map((b) => <BattleCard key={b.id} battle={b} note={`${compact(b.views_per_day)} views a day`} />)}
          </Rail>
        )}

        <Rail title="Latest battles" to="/battles">
          {latest.map((b) => <BattleCard key={b.id} battle={b} />)}
        </Rail>

        <Rail title="Top 10 emcees by battles" to="/emcees" linkLabel="All emcees">
          {d.topEmcees.map((e, i) => <EmceeCard key={e.slug} emcee={e} rank={i + 1} />)}
        </Rail>

        {d.leagueRows.map((l) => (
          <Rail key={l.slug} title={l.name} to={`/leagues/${l.slug}`} linkLabel={`All ${n(l.battles)}`}>
            {l.items.map((b) => <BattleCard key={b.id} battle={b} showLeague={false} />)}
          </Rail>
        ))}

        <p className="tally">
          {n(d.stats.battles)} battles and {n(d.stats.emcees)} emcees from {n(d.stats.leagues)} leagues, and counting.
        </p>
      </div>
    </>
  );
}
