import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Chips, ClearFilters, FilterGroup, MultiSelect, Status, useApi, useFilters, useTitle, yearOptions } from './shared.jsx';
import { PlayRelease } from './player.jsx';

const KIND = { crew: 'Crew', group: 'Group', label: 'Label' };
const RKIND = { album: 'Album', ep: 'EP', single: 'Single', mixtape: 'Mixtape' };
const initials = (name) => name.split(/\s+/).map((w) => w[0]).join('').slice(0, 3).toUpperCase();

export function ReleaseCard({ release, showArtist = true }) {
  const [broken, setBroken] = useState(false);
  return (
    <Link to={`/releases/${release.slug}`} className="rcard">
      <span className="rcard-cover">
        {release.cover && !broken ? <img src={release.cover} alt="" loading="lazy" decoding="async" onError={() => setBroken(true)} /> : <span className="rcard-blank">{initials(release.title)}</span>}
        <PlayRelease release={release} label="" className="rcard-play" />
      </span>
      <span className="rcard-title">{release.title}</span>
      <span className="card-meta">
        {showArtist && <span>{release.artist}</span>}
        <span>{[RKIND[release.kind], release.year].filter(Boolean).join(', ')}</span>
      </span>
    </Link>
  );
}

export function CrewCard({ crew }) {
  return (
    <Link to={`/crews/${crew.slug}`} className="crewcard">
      <span className="crewcard-img">{crew.image_url ? <img src={crew.image_url} alt="" loading="lazy" /> : <span>{initials(crew.name)}</span>}</span>
      <span className="crewcard-body">
        <span className="crewcard-name">{crew.name}</span>
        <span className="card-meta">
          <span>{[KIND[crew.kind], crew.founded_year && `since ${crew.founded_year}`].filter(Boolean).join(', ')}</span>
          {crew.hometown && <span>{crew.hometown}</span>}
        </span>
        {crew.some_members?.length > 0 && (
          <span className="crewcard-members">{crew.some_members.join(', ')}{crew.members > crew.some_members.length ? ` and ${crew.members - crew.some_members.length} more` : ''}</span>
        )}
      </span>
    </Link>
  );
}

export default function Music() {
  useTitle('Music');
  const state = useApi('/music');
  const all = state.data;
  // Filters, several choices each: ?crew=label,group&type=album,ep&year=2024
  const { pick, choose, clear } = useFilters();
  const crewKinds = pick('crew');
  const types = pick('type');
  const yearsOn = pick('year');
  const kindsHere = [...new Set((all?.crews || []).map((c) => c.kind))];
  const typesHere = [...new Set((all?.releases || []).map((r) => r.kind))];
  const d = all && {
    ...all,
    crews: all.crews.filter((c) => !crewKinds.length || crewKinds.includes(c.kind)),
    releases: all.releases.filter((r) => (!types.length || types.includes(r.kind)) && (!yearsOn.length || yearsOn.includes(String(r.year)))),
  };
  const PLURAL = { crew: 'Crews', group: 'Groups', label: 'Labels', album: 'Albums', ep: 'EPs', single: 'Singles', mixtape: 'Mixtapes' };
  return (
    <div className="stack narrow-top">
      <header className="page-head">
        <h1 className="page-title">Music</h1>
        <p className="count-line">The crews, groups and labels behind the emcees, and the records they’ve put out.</p>
      </header>
      {!d ? <Status state={state} /> : (
        <>
          <section>
            <h2 className="section-title">Crews and labels</h2>
            {kindsHere.length > 1 && (
              <div className="filterbar section-filters">
                <FilterGroup label="Show">
                  <Chips label="Show" multiple value={crewKinds} onChange={(v) => choose('crew', v)}
                    options={[{ value: '', label: 'All' }, ...Object.keys(KIND).filter((k) => kindsHere.includes(k)).map((k) => ({ value: k, label: PLURAL[k] }))]} />
                </FilterGroup>
              </div>
            )}
            {d.crews.length === 0 ? <p className="status">{crewKinds.length ? 'None of these yet.' : 'None yet.'}</p> : (
              <div className="crew-grid">{d.crews.map((c) => <CrewCard key={c.slug} crew={c} />)}</div>
            )}
          </section>
          {d.rivals?.length > 0 && (
            <section>
              <h2 className="section-title">Rivals on record</h2>
              <p className="count-line">Emcees who faced each other in battle and share a track.</p>
              <div className="rivals">
                {d.rivals.map((r) => (
                  <Link key={`${r.a_slug}-${r.b_slug}`} to={`/compare?a=${r.a_slug}&b=${r.b_slug}`} className="rival-card">
                    <span className="rival-faces">
                      <span className="rf a">{r.a_photo ? <img src={r.a_photo} alt="" loading="lazy" /> : r.a_name[0]}</span>
                      <span className="rf b">{r.b_photo ? <img src={r.b_photo} alt="" loading="lazy" /> : r.b_name[0]}</span>
                    </span>
                    <span className="rival-names"><span className="a">{r.a_name}</span> <span className="vs">&amp;</span> <span className="b">{r.b_name}</span></span>
                    <span className="rival-story">
                      Battled{r.battle_year ? ` in ${r.battle_year}` : ''}{r.battles > 1 ? ` (${r.battles} times)` : ''}.
                      {' '}On “{r.track_title}”{r.track_year ? ` in ${r.track_year}` : ''}{r.tracks > 1 ? ` and ${r.tracks - 1} more` : ''}.
                    </span>
                  </Link>
                ))}
              </div>
            </section>
          )}
          <section>
            <h2 className="section-title">Releases</h2>
            {all.releases.length > 1 && (
              <div className="filterbar section-filters">
                {typesHere.length > 1 && (
                  <FilterGroup label="Type">
                    <Chips label="Type" multiple value={types} onChange={(v) => choose('type', v)}
                      options={[{ value: '', label: 'All types' }, ...Object.keys(RKIND).filter((k) => typesHere.includes(k)).map((k) => ({ value: k, label: PLURAL[k] }))]} />
                  </FilterGroup>
                )}
                <div className="filter-row">
                  <FilterGroup label="Year">
                    <MultiSelect label="Year" none="Any year" value={yearsOn} onChange={(v) => choose('year', [...v].sort((a, b) => b - a))}
                      options={yearOptions(all.releases.map((r) => r.year))} />
                  </FilterGroup>
                  {(types.length > 0 || yearsOn.length > 0) && <ClearFilters onClick={() => clear(['type', 'year'])} />}
                </div>
              </div>
            )}
            {d.releases.length === 0 ? <p className="status">{types.length || yearsOn.length ? 'No releases match. Try other types or years.' : 'None yet.'}</p> : (
              <div className="release-grid">{d.releases.map((r) => <ReleaseCard key={r.slug} release={r} />)}</div>
            )}
          </section>
          <p className="status">Know a crew or a record that should be here? <Link className="inline-link" to="/submit?type=music">Suggest it</Link>.</p>
        </>
      )}
    </div>
  );
}
