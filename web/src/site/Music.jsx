import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Status, useApi, useTitle } from './shared.jsx';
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
  const d = state.data;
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
            {d.crews.length === 0 ? <p className="status">None yet.</p> : (
              <div className="crew-grid">{d.crews.map((c) => <CrewCard key={c.slug} crew={c} />)}</div>
            )}
          </section>
          <section>
            <h2 className="section-title">Releases</h2>
            {d.releases.length === 0 ? <p className="status">None yet.</p> : (
              <div className="release-grid">{d.releases.map((r) => <ReleaseCard key={r.slug} release={r} />)}</div>
            )}
          </section>
          <p className="status">Know a crew or a record that should be here? <Link className="inline-link" to="/submit?type=other">Tell us</Link>.</p>
        </>
      )}
    </div>
  );
}
