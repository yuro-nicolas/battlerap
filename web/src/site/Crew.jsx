import { Link, useParams } from 'react-router-dom';
import { Status, n, useApi, useTitle } from './shared.jsx';
import { BackLink } from './Tournament.jsx';
import { Mentions } from './Mentions.jsx';
import { ReleaseCard } from './Music.jsx';
import { releaseQueue, usePlayer } from './player.jsx';

const KIND = { crew: 'Crew', group: 'Group', label: 'Label' };
const LINKS = [['facebook', 'Facebook'], ['instagram', 'Instagram'], ['youtube', 'YouTube'], ['spotify', 'Spotify']];
const years = (m) => (m.since || m.until ? `${m.since ?? ''}${m.until ? `–${m.until}` : m.since ? '–' : ''}` : '');

/** Plays the crew's own releases, one after another. */
function PlayCrew({ crew }) {
  const p = usePlayer();
  const list = crew.releases.filter((r) => r.playable > 0 || r.spotify_url).slice(0, 6);
  if (!list.length) return null;
  return (
    <button type="button" className="btn primary" onClick={async () => {
      const full = await Promise.all(list.map((r) => fetch(`/api/public/releases/${r.slug}`).then((x) => x.json())));
      p.play(full.flatMap(releaseQueue));
    }}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>
      Play {crew.name}
    </button>
  );
}

export default function Crew() {
  const { slug } = useParams();
  const state = useApi(`/crews/${slug}`);
  const c = state.data;
  useTitle(c?.name);
  if (!c) return <Status state={state} notFound="This crew isn't on record." />;
  const links = LINKS.filter(([k]) => c.links?.[k]);

  return (
    <article className="stack narrow-top crew-page">
      <BackLink to="/music" label="Music" />
      <header className="crew-head">
        <div className="crew-img">{c.image_url ? <img src={c.image_url} alt={c.name} /> : <span>{c.name.split(/\s+/).map((w) => w[0]).join('').slice(0, 3)}</span>}</div>
        <div className="crew-main">
          <p className="crew-kind">{KIND[c.kind]}</p>
          <h1 className="page-title">{c.name}</h1>
          <p className="meta-pills">
            {c.founded_year && <span className="pill">Since {c.founded_year}</span>}
            {c.hometown && <span className="pill">{[c.hometown, c.region].filter(Boolean).join(', ')}</span>}
            <span className="pill">{n(c.members.length)} {c.members.length === 1 ? 'member' : 'members'}</span>
          </p>
          {c.description && <div className="profile-bio">{c.description.split(/\n\s*\n/).map((x, i) => <p key={i}>{x}</p>)}</div>}
          <div className="crew-actions">
            <PlayCrew crew={c} />
            {links.map(([k, label]) => <a key={k} className="btn ghost small" href={c.links[k]} target="_blank" rel="noreferrer">{label}</a>)}
          </div>
        </div>
      </header>

      {c.members.length > 0 && (
        <section>
          <h2 className="section-title">Members</h2>
          <ul className="members">
            {c.members.map((m, i) => {
              const inner = (
                <>
                  <span className="member-photo">
                    {m.emcee?.photo_url ? <img src={m.emcee.photo_url} alt="" loading="lazy" /> : <span>{m.name[0]}</span>}
                  </span>
                  <span className="member-body">
                    <span className="member-name">{m.emcee?.name ?? m.name}</span>
                    <span className="member-meta">{[m.role, years(m)].filter(Boolean).join(', ')}</span>
                    {m.emcee && m.emcee.battles > 0 && <span className="member-battles">{n(m.emcee.battles)} {m.emcee.battles === 1 ? 'battle' : 'battles'}</span>}
                  </span>
                </>
              );
              return <li key={i}>{m.emcee ? <Link to={`/emcees/${m.emcee.slug}`} className="member linked">{inner}</Link> : <span className="member">{inner}</span>}</li>;
            })}
          </ul>
        </section>
      )}

      {c.releases.length > 0 && (
        <section>
          <h2 className="section-title">Releases</h2>
          <div className="release-grid">{c.releases.map((r) => <ReleaseCard key={r.slug} release={r} showArtist={false} />)}</div>
        </section>
      )}
      {c.member_releases.length > 0 && (
        <section>
          <h2 className="section-title">From the members</h2>
          <div className="release-grid">{c.member_releases.map((r) => <ReleaseCard key={r.slug} release={r} />)}</div>
        </section>
      )}
      <Mentions kind="crew" slug={c.slug} />
      <p className="fix-links"><Link to="/submit?type=other">Report a problem with this page</Link></p>
    </article>
  );
}
