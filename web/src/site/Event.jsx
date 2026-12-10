import { Link, useParams } from 'react-router-dom';
import { BackLink } from './Tournament.jsx';
import { Status, Thumb, useApi, useTitle } from './shared.jsx';
import { DateBlock, fmtEventDate } from './Events.jsx';

function Names({ side }) {
  return side.map((m, i) => (
    <span key={i}>
      {i > 0 && ' & '}
      {m.slug ? <Link to={`/emcees/${m.slug}`}>{m.name}</Link> : m.name}
    </span>
  ));
}

export default function Event() {
  const { slug } = useParams();
  const state = useApi(`/events/${slug}`);
  const e = state.data;
  useTitle(e?.name);
  if (!e) return <Status state={state} notFound="This event isn't on record." />;
  const where = [e.venue, e.city].filter(Boolean).join(', ');
  const uploaded = e.card.filter((m) => m.battle).length;

  return (
    <article className="stack narrow-top event">
      <BackLink to="/events" label="All events" />
      <header className="event-head">
        <DateBlock date={e.date} big />
        <div className="event-title">
          <h1 className="page-title">{e.name}</h1>
          <p className="event-when">{fmtEventDate(e.date)}{e.start_time && `, ${e.start_time}`}</p>
          {where && <p className="event-where">{where}</p>}
          <p className="meta-pills">
            {e.league && <Link className="pill" to={`/leagues/${e.league_slug}`}>{e.league}</Link>}
            {e.place && <Link className="pill" to={`/map?at=${e.place.lat},${e.place.lng}`}>See on map</Link>}
            {e.source_url && <a className="pill" href={e.source_url} target="_blank" rel="noreferrer">Event post</a>}
          </p>
        </div>
        {e.poster_url && <img className="event-poster" src={e.poster_url} alt={`Poster for ${e.name}`} loading="lazy" />}
      </header>

      {e.notes && <p className="event-notes">{e.notes}</p>}

      <section>
        <h2 className="section-title">The card</h2>
        {e.card.length === 0 ? (
          <p className="status">The matchups haven’t been announced yet.</p>
        ) : (
          <>
            {!e.upcoming && <p className="status">{uploaded === e.card.length ? 'Every battle from this event is up.' : `${uploaded} of ${e.card.length} battles are up so far. The rest appear here when the league uploads them.`}</p>}
            <ol className="event-card">
              {e.card.map((m, i) => (
                <li key={i} className={m.battle ? 'has-video' : ''}>
                  <span className="ec-match">
                    {m.sides.map((side, j) => (
                      <span key={j} className={`ec-side side-${j % 2 ? 'b' : 'a'}`}>
                        {j > 0 && <span className="ec-vs">vs</span>}
                        <Names side={side} />
                      </span>
                    ))}
                  </span>
                  {m.battle ? (
                    <Link to={`/battles/${m.battle.id}`} className="ec-watch">
                      <Thumb videoId={m.battle.youtube_video_id} src={m.battle.thumbnail_url} label="" />
                      <span>Watch</span>
                    </Link>
                  ) : !e.upcoming && <span className="ec-wait">Not up yet</span>}
                </li>
              ))}
            </ol>
          </>
        )}
      </section>
      <p className="fix-links"><Link to="/submit?type=other">Report a problem with this event</Link></p>
    </article>
  );
}
