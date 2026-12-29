import { Link, useParams } from 'react-router-dom';
import { Rail, Status, fmtDate, useApi, useTitle } from './shared.jsx';
import { BackLink } from './Tournament.jsx';
import { Mentions } from './Mentions.jsx';
import { ReleaseCard } from './Music.jsx';
import { releaseQueue, usePlayer, Vinyl } from './player.jsx';

const RKIND = { album: 'Album', ep: 'EP', single: 'Single', mixtape: 'Mixtape' };

function Credits({ list }) {
  return list.map((a, i) => (
    <span key={i}>
      {i > 0 && (i === list.length - 1 ? ' & ' : ', ')}
      {a.link ? <Link to={`/${a.link.type === 'crew' ? 'crews' : 'emcees'}/${a.link.slug}`}>{a.name}</Link> : a.name}
    </span>
  ));
}

export default function Release() {
  const { slug } = useParams();
  const state = useApi(`/releases/${slug}`);
  const r = state.data;
  const p = usePlayer();
  useTitle(r ? `${r.title} by ${r.artist}` : null);
  if (!r) return <Status state={state} notFound="This release isn't on record." />;
  const queue = releaseQueue(r);
  const nowHere = p.current?.href === `/releases/${r.slug}`;

  return (
    <article className="stack narrow-top release-page">
      <BackLink to="/music" label="Music" />
      <header className="release-head">
        <div className="release-art">
          <Vinyl cover={r.cover} spinning={nowHere && p.playing} size="lg" />
          {r.cover ? <img className="release-cover" src={r.cover} alt={`Cover of ${r.title}`} /> : <div className="release-cover blank">{r.title}</div>}
        </div>
        <div className="release-main">
          <p className="crew-kind">{[RKIND[r.kind], r.release_date ? fmtDate(r.release_date) : r.year].filter(Boolean).join(', ')}</p>
          <h1 className="page-title">{r.title}</h1>
          <p className="release-by">by <Credits list={r.artists} /></p>
          <div className="crew-actions">
            {queue.length > 0 && (
              <button type="button" className="btn primary" onClick={() => (nowHere ? p.toggle() : p.play(queue))}>
                <svg viewBox="0 0 24 24" aria-hidden="true">{nowHere && p.playing ? <path d="M7 5h4v14H7zm6 0h4v14h-4z" /> : <path d="M8 5v14l11-7z" />}</svg>
                {nowHere ? (p.playing ? 'Pause' : 'Resume') : queue.length === 1 && !r.tracks.length ? 'Play album' : 'Play'}
              </button>
            )}
            {r.spotify_url && <a className="btn ghost small" href={r.spotify_url} target="_blank" rel="noreferrer">Open in Spotify</a>}
            {r.apple_url && <a className="btn ghost small" href={r.apple_url} target="_blank" rel="noreferrer">Listen on Apple Music</a>}
            {r.youtube_url && <a className="btn ghost small" href={r.youtube_url} target="_blank" rel="noreferrer">Open on YouTube</a>}
          </div>
          {r.notes && <div className="profile-bio">{r.notes.split(/\n\s*\n/).map((x, i) => <p key={i}>{x}</p>)}</div>}
        </div>
      </header>

      {r.tracks.length > 0 && (
        <section>
          <h2 className="section-title">Tracks</h2>
          <ol className="tracklist">
            {r.tracks.map((t) => {
              const qi = queue.findIndex((q) => q.key === `${r.slug}#${t.position}`);
              const playingThis = nowHere && p.current?.key === `${r.slug}#${t.position}`;
              return (
                <li key={t.position} className={playingThis ? 'on' : ''}>
                  {qi >= 0 ? (
                    <button type="button" className="track-play" onClick={() => (playingThis ? p.toggle() : p.play(queue, qi))} aria-label={`${playingThis && p.playing ? 'Pause' : 'Play'} ${t.title}`}>
                      <span className="track-no">{t.position}</span>
                      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>
                    </button>
                  ) : <span className="track-no idle">{t.position}</span>}
                  <span className="track-body">
                    <span className="track-title">{t.title}</span>
                    {t.artists && <span className="track-artists"><Credits list={t.artists} /></span>}
                    {t.producers && <span className="track-producers">Produced by <Credits list={t.producers} /></span>}
                  </span>
                  <span className="track-src">{t.youtube_id ? 'Full song' : t.spotify_url ? 'Spotify' : ''}</span>
                </li>
              );
            })}
          </ol>
        </section>
      )}

      <Mentions kind="release" slug={r.slug} />

      {r.more.length > 0 && (
        <Rail title={`More from ${r.artists[0]?.name ?? r.artist}`}>
          {r.more.map((x) => <ReleaseCard key={x.slug} release={x} />)}
        </Rail>
      )}
      <p className="fix-links"><Link to="/submit?type=other">Report a problem with this page</Link></p>
    </article>
  );
}
