import { Link } from 'react-router-dom';
import { Chips, ClearFilters, FilterGroup, MultiSelect, Status, useApi, useFilters, useTitle, yearOptions } from './shared.jsx';

const parts = (d) => {
  const date = new Date(d);
  const opt = (o) => date.toLocaleDateString('en-PH', { ...o, timeZone: 'Asia/Manila' });
  return { day: opt({ day: 'numeric' }), month: opt({ month: 'short' }), weekday: opt({ weekday: 'short' }), year: opt({ year: 'numeric' }) };
};
export const fmtEventDate = (d) => new Date(d).toLocaleDateString('en-PH', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'Asia/Manila' });

export function DateBlock({ date, big = false }) {
  const p = parts(date);
  return (
    <span className={big ? 'dateblock big' : 'dateblock'} aria-hidden="true">
      <span className="db-month">{p.month}</span>
      <span className="db-day">{p.day}</span>
      <span className="db-week">{p.weekday}</span>
    </span>
  );
}

/** Upcoming event as a card, for rails and the events page. */
export function EventCard({ event }) {
  const where = [event.venue, event.city].filter(Boolean).join(', ');
  return (
    <Link to={`/events/${event.slug}`} className="evcard">
      <DateBlock date={event.date} />
      <span className="ev-body">
        <span className="ev-name">{event.name}</span>
        {where && <span className="ev-where">{where}</span>}
        {event.headline.length > 0 && <span className="ev-card">{event.headline.join(', ')}{event.matchups > event.headline.length && ` and ${event.matchups - event.headline.length} more`}</span>}
        {event.league && <span className="ev-league">{event.league}</span>}
      </span>
    </Link>
  );
}

export function EventsTabs({ current }) {
  return (
    <nav className="view-tabs" aria-label="View">
      <Link to="/events" className={current === 'list' ? 'on' : ''} aria-current={current === 'list' ? 'page' : undefined}>List</Link>
      <Link to="/map" className={current === 'map' ? 'on' : ''} aria-current={current === 'map' ? 'page' : undefined}>Map</Link>
    </nav>
  );
}

export default function Events() {
  useTitle('Events');
  const state = useApi('/events');
  const all = state.data;
  const { pick, choose, clear } = useFilters();
  const leaguesOn = pick('league');
  const yearsOn = pick('year');
  const keep = (e) => (!leaguesOn.length || leaguesOn.includes(e.league_slug || 'none'))
    && (!yearsOn.length || yearsOn.includes(parts(e.date).year));
  const everyEvent = all ? [...all.upcoming, ...all.past] : [];
  const leagueChoices = [...new Map(everyEvent.map((e) => [e.league_slug || 'none', e.league || 'No league'])).entries()]
    .map(([value, label]) => ({ value, label }));
  const d = all && { upcoming: all.upcoming.filter(keep), past: all.past.filter(keep) };
  const filtered = leaguesOn.length > 0 || yearsOn.length > 0;
  const byYear = [];
  for (const e of d?.past || []) {
    const y = parts(e.date).year;
    if (byYear.at(-1)?.year !== y) byYear.push({ year: y, events: [] });
    byYear.at(-1).events.push(e);
  }

  return (
    <div className="stack narrow-top">
      <header className="page-head with-tabs">
        <h1 className="page-title">Events</h1>
        <EventsTabs current="list" />
      </header>
      {!d ? <Status state={state} /> : (
        <>
          {everyEvent.length > 0 && (
            <div className="filterbar">
              {leagueChoices.length > 1 && (
                <FilterGroup label="League">
                  <Chips label="League" multiple value={leaguesOn} onChange={(v) => choose('league', v)}
                    options={[{ value: '', label: 'All leagues' }, ...leagueChoices]} />
                </FilterGroup>
              )}
              <div className="filter-row">
                <FilterGroup label="Year">
                  <MultiSelect label="Year" none="Any year" value={yearsOn} onChange={(v) => choose('year', [...v].sort((a, b) => b - a))}
                    options={yearOptions(everyEvent.map((e) => parts(e.date).year))} />
                </FilterGroup>
                {filtered && <ClearFilters onClick={() => clear(['league', 'year'])} />}
              </div>
            </div>
          )}
          {filtered && d.upcoming.length === 0 && d.past.length === 0 && <p className="status">No events match. Try other leagues or years.</p>}
          {(!filtered || d.upcoming.length > 0) && <section>
            <h2 className="section-title">Coming up</h2>
            {d.upcoming.length === 0 ? (
              <p className="status">No upcoming events on record. Know one? <Link className="inline-link" to="/submit?type=event">Send it in</Link>.</p>
            ) : (
              <div className="events-grid">{d.upcoming.map((e) => <EventCard key={e.slug} event={e} />)}</div>
            )}
          </section>}
          {byYear.map((g) => (
            <section key={g.year}>
              <h2 className="section-title">{g.year}</h2>
              <ul className="past-events">
                {g.events.map((e) => (
                  <li key={e.slug}>
                    <Link to={`/events/${e.slug}`}>
                      <span className="pe-date">{parts(e.date).month} {parts(e.date).day}</span>
                      <span className="pe-name">{e.name}</span>
                      <span className="pe-where">{[e.city, e.league].filter(Boolean).join(', ')}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {d.upcoming.length > 0 && <p className="status">Missing an event? <Link className="inline-link" to="/submit?type=event">Send it in</Link>.</p>}
        </>
      )}
    </div>
  );
}
