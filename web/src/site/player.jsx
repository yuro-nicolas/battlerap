import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

// The vinyl player: one per site, kept in the layout so music keeps playing between pages.
// Spotify plays through its official embed (visible in the card, as Spotify's rules require);
// YouTube is the fallback for songs that aren't on Spotify, also through its visible player.

const PlayerContext = createContext(null);
export const usePlayer = () => useContext(PlayerContext);

/** https://open.spotify.com/track/ID → spotify:track:ID */
export const spotifyUri = (url) => {
  const m = String(url ?? '').match(/open\.spotify\.com\/(album|track|playlist)\/([A-Za-z0-9]+)/);
  return m ? `spotify:${m[1]}:${m[2]}` : null;
};

/** The queue for a release: its playable tracks, or the whole album from Spotify. */
export function releaseQueue(rel) {
  const base = { cover: rel.cover, href: `/releases/${rel.slug}`, release: rel.title };
  const tracks = (rel.tracks || [])
    .filter((t) => t.spotify_url || t.youtube_id)
    .map((t) => ({
      ...base,
      key: `${rel.slug}#${t.position}`,
      title: t.title,
      artist: t.artist || rel.artist,
      spotify: spotifyUri(t.spotify_url),
      youtube: t.youtube_id,
    }));
  if (tracks.length) return tracks;
  const album = spotifyUri(rel.spotify_url);
  return album ? [{ ...base, key: rel.slug, title: rel.title, artist: rel.artist, spotify: album }] : [];
}

function loadScript(src, ready) {
  if (document.querySelector(`script[src="${src}"]`)) return;
  window[ready.name] = ready.fn;
  const s = document.createElement('script');
  s.src = src;
  s.async = true;
  document.body.append(s);
}

let spotifyApi = null;
const spotifyWaiters = [];
function getSpotify() {
  return new Promise((resolve) => {
    if (spotifyApi) return resolve(spotifyApi);
    spotifyWaiters.push(resolve);
    loadScript('https://open.spotify.com/embed/iframe-api/v1', {
      name: 'onSpotifyIframeApiReady',
      fn: (api) => { spotifyApi = api; spotifyWaiters.splice(0).forEach((f) => f(api)); },
    });
  });
}
let ytReady = null;
export function getYouTube() {
  if (!ytReady) {
    ytReady = new Promise((resolve) => {
      if (window.YT?.Player) return resolve(window.YT);
      loadScript('https://www.youtube.com/iframe_api', { name: 'onYouTubeIframeAPIReady', fn: () => resolve(window.YT) });
    });
  }
  return ytReady;
}

export function PlayerProvider({ children }) {
  const [queue, setQueue] = useState([]);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [open, setOpen] = useState(false); // queue list shown
  const [docked, setDocked] = useState(false); // folded away while a battle video plays
  const [big, setBig] = useState(false); // the full turntable view
  const [progress, setProgress] = useState({ position: 0, duration: 0 }); // milliseconds, for the tonearm
  const pausers = useRef(new Set()); // how the active embeds pause
  const controls = useRef(null); // { toggle } from the active embed
  const [nudge, setNudge] = useState(0); // bumps to point the listener at Spotify's play button

  const play = useCallback((items, start = 0) => {
    if (!items?.length) return;
    setQueue(items);
    setIndex(Math.min(start, items.length - 1));
  }, []);
  const next = useCallback(() => setIndex((i) => (i + 1 < queue.length ? i + 1 : i)), [queue.length]);
  const prev = useCallback(() => setIndex((i) => Math.max(0, i - 1)), []);
  const close = useCallback(() => { setQueue([]); setIndex(0); setPlaying(false); setDocked(false); setBig(false); }, []);
  // A battle video started: pause the music and fold the card out of the video's way.
  const pauseForVideo = useCallback(() => {
    pausers.current.forEach((pause) => pause());
    setDocked(true);
    setBig(false);
  }, []);

  const value = useMemo(() => ({
    queue, index, current: queue[index] ?? null, playing, open, docked, pausers, big, progress, controls, nudge,
    play: (items, start) => { setDocked(false); play(items, start); },
    // Pause or resume what's loaded. Spotify can be paused from here, but resuming has to happen
    // in Spotify's own player (or it plays a preview), so that just points at its button.
    toggle: () => { setDocked(false); controls.current?.toggle(); },
    pointAtSpotify: () => setNudge((n) => n + 1),
    next, prev, close, setIndex, setPlaying, setOpen, setDocked, pauseForVideo, setBig, setProgress,
  }), [queue, index, playing, open, docked, big, progress, nudge, play, next, prev, close, pauseForVideo]);
  return <PlayerContext.Provider value={value}>{children}</PlayerContext.Provider>;
}

/** The record: cover art as its label; spins while music plays. */
export function Vinyl({ cover, spinning, size = 'md' }) {
  return (
    <span className={`vinyl ${size}${spinning ? ' spinning' : ''}`} aria-hidden="true">
      <span className="vinyl-disc">
        <span className="vinyl-label">{cover ? <img src={cover} alt="" onError={(e) => { e.currentTarget.style.display = 'none'; }} /> : null}</span>
      </span>
      <svg className="tonearm" viewBox="0 0 60 100">
        <circle cx="48" cy="10" r="7" />
        <path d="M48 10 L44 70 L30 88" />
        <rect x="24" y="84" width="12" height="9" rx="2" transform="rotate(30 30 88)" />
      </svg>
    </span>
  );
}

const clock = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * The big deck: plinth, platter, the record spinning at 33⅓, and a tonearm that drops onto the
 * outer groove when a song starts and creeps toward the label as it plays.
 */
export function Turntable({ cover, spinning, progress }) {
  const frac = progress.duration > 0 ? Math.min(1, progress.position / progress.duration) : 0;
  const onRecord = spinning || frac > 0;
  const angle = onRecord ? 29 + frac * 15 : 4; // degrees from the rest position
  return (
    <div className="deck" aria-hidden="true">
      <div className="plinth">
        <span className="deck-stripe" />
        <div className="platter">
          <Vinyl cover={cover} spinning={spinning} size="xl" />
        </div>
        <span className="arm-rest" />
        <span className="arm-base" />
        <svg className="big-arm" viewBox="0 0 120 480" style={{ transform: `rotate(${angle}deg)` }}>
          <rect className="arm-weight" x="44" y="4" width="32" height="34" rx="6" />
          <line className="arm-tube" x1="60" y1="50" x2="60" y2="438" />
          <rect className="arm-head" x="49" y="432" width="22" height="44" rx="4" />
          <circle className="arm-pivot" cx="60" cy="50" r="15" />
        </svg>
        <span className={`deck-led${spinning ? ' on' : ''}`} />
        <span className="deck-speed">33⅓</span>
      </div>
    </div>
  );
}

export function VinylPlayer() {
  const p = usePlayer();
  const { current, queue, index, playing, open } = p;
  const spEl = useRef(null);
  const ytEl = useRef(null);
  const sp = useRef(null); // Spotify controller
  const yt = useRef(null); // YouTube player
  const ended = useRef(false);
  const source = current ? (current.spotify ? 'spotify' : current.youtube ? 'youtube' : null) : null;

  // Load the current item into the right player.
  useEffect(() => {
    if (!current) return undefined;
    let cancelled = false;
    ended.current = false;
    p.setPlaying(false);
    p.setProgress({ position: 0, duration: 0 });
    if (source === 'spotify') {
      yt.current?.pauseVideo?.();
      getSpotify().then((api) => {
        if (cancelled) return;
        if (sp.current && spEl.current?.contains(sp.host)) {
          // Load only: starting Spotify from code gets a preview even for logged-in listeners,
          // so the listener presses play in Spotify's own player.
          sp.current.loadUri(current.spotify);
          return;
        }
        const host = document.createElement('div'); // the embed replaces this element, not one React owns
        spEl.current.append(host);
        sp.host = null;
        api.createController(host, { uri: current.spotify, width: '100%', height: 80 }, (ctrl) => {
          sp.current = ctrl;
          sp.host = spEl.current?.querySelector('iframe') ?? null;
          p.pausers.current.add(() => ctrl.pause());
          ctrl.addListener('playback_update', (e) => {
            const { isPaused, position, duration } = e.data;
            p.setPlaying(!isPaused);
            p.setProgress({ position, duration });
            // Move on when a track finishes (an album plays through on its own).
            if (isPaused && duration > 0 && position >= duration - 800 && !ended.current) {
              ended.current = true;
              p.next();
            }
          });
        });
      });
    } else if (source === 'youtube') {
      sp.current?.pause?.();
      getYouTube().then((YT) => {
        if (cancelled) return;
        if (yt.current?.loadVideoById && ytEl.current?.contains(yt.host)) {
          yt.current.loadVideoById(current.youtube);
          return;
        }
        const host = document.createElement('div');
        ytEl.current.append(host);
        yt.host = host;
        yt.current = new YT.Player(host, {
          host: 'https://www.youtube-nocookie.com',
          videoId: current.youtube,
          width: '100%',
          height: '100%',
          playerVars: { autoplay: 1, playsinline: 1, rel: 0, modestbranding: 1 },
          events: {
            onReady: (e) => { yt.host = e.target.getIframe?.() ?? yt.host; p.pausers.current.add(() => e.target.pauseVideo()); },
            onStateChange: (e) => {
              p.setPlaying(e.data === 1);
              if (e.data === 0) p.next();
            },
          },
        });
      });
    }
    return () => { cancelled = true; };
  }, [current?.key, source]); // eslint-disable-line react-hooks/exhaustive-deps

  // Closing the player stops the music and forgets its embeds: they left the page with the card,
  // so the next Play builds fresh ones.
  useEffect(() => {
    if (current) return;
    try { sp.current?.pause?.(); sp.current?.destroy?.(); } catch { /* already gone */ }
    try { yt.current?.stopVideo?.(); yt.current?.destroy?.(); } catch { /* already gone */ }
    sp.current = null;
    sp.host = null;
    yt.current = null;
    yt.host = null;
    p.pausers.current.clear();
    p.setPlaying(false);
    p.setProgress({ position: 0, duration: 0 });
  }, [current]); // eslint-disable-line react-hooks/exhaustive-deps

  // What "pause / resume" means for the source that's playing.
  p.controls.current = {
    toggle: () => {
      if (source === 'youtube') {
        const y = yt.current;
        if (!y?.getPlayerState) return;
        if (y.getPlayerState() === 1) y.pauseVideo(); else y.playVideo();
      } else if (source === 'spotify') {
        if (playing) sp.current?.pause?.();
        else p.pointAtSpotify();
      }
    },
  };
  const [nudging, setNudging] = useState(false);
  useEffect(() => {
    if (!p.nudge) return undefined;
    setNudging(true);
    const t = setTimeout(() => setNudging(false), 2400);
    return () => clearTimeout(t);
  }, [p.nudge]);

  // YouTube doesn't announce its position, so ask it once a second while it plays.
  useEffect(() => {
    if (source !== 'youtube' || !playing) return undefined;
    const t = setInterval(() => {
      const y = yt.current;
      if (y?.getCurrentTime) p.setProgress({ position: y.getCurrentTime() * 1000, duration: (y.getDuration?.() || 0) * 1000 });
    }, 1000);
    return () => clearInterval(t);
  }, [source, playing]); // eslint-disable-line react-hooks/exhaustive-deps

  // The big view: Escape closes it, and the page behind doesn't scroll.
  useEffect(() => {
    if (!p.big) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') p.setBig(false); };
    document.addEventListener('keydown', onKey);
    const before = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = before; };
  }, [p.big]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!current) return null;
  return (
    <aside className={`music-player${open ? ' open' : ''}${p.docked ? ' docked' : ''}${p.big ? ' big' : ''}${nudging ? ' nudge' : ''}`} aria-label="Music player" aria-modal={p.big || undefined} role={p.big ? 'dialog' : undefined}>
      {p.docked && (
        <button type="button" className="player-resume" onClick={() => p.setDocked(false)}>
          <Vinyl cover={current.cover} size="sm" />
          <span><strong>Music paused</strong><span>{current.title}</span></span>
          <span className="resume-word">Show</span>
        </button>
      )}
      {p.big && (
        <button type="button" className="deck-btn" onClick={p.toggle} aria-label={playing ? 'Pause' : 'Play'}>
          <Turntable cover={current.cover} spinning={playing} progress={p.progress} />
        </button>
      )}
      <div className="player-side">
      {p.big && <p className="np-label">Now playing{queue.length > 1 ? `, track ${index + 1} of ${queue.length}` : ''}</p>}
      <div className="player-top">
        <button type="button" className="vinyl-btn" onClick={p.toggle} aria-label={playing ? 'Pause' : 'Play'} aria-pressed={playing}>
          <Vinyl cover={current.cover} spinning={playing} />
          <span className="vinyl-state" aria-hidden="true">
            {playing
              ? <svg viewBox="0 0 24 24"><path d="M7 5h4v14H7zm6 0h4v14h-4z" /></svg>
              : <svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z" /></svg>}
          </span>
        </button>
        <div className="player-now">
          <Link to={current.href} className="player-title">{current.title}</Link>
          <span className="player-artist">{current.artist}</span>
        </div>
        <div className="player-buttons">
          <button type="button" onClick={p.prev} disabled={index === 0} aria-label="Previous">
            <svg viewBox="0 0 24 24"><path d="M6 5h2v14H6zM20 5v14L9 12z" /></svg>
          </button>
          <button type="button" onClick={p.next} disabled={index >= queue.length - 1} aria-label="Next">
            <svg viewBox="0 0 24 24"><path d="M16 5h2v14h-2zM4 5v14l11-7z" /></svg>
          </button>
          {queue.length > 1 && (
            <button type="button" onClick={() => p.setOpen(!open)} aria-expanded={open} aria-label={open ? 'Hide the queue' : 'Show the queue'}>
              <svg viewBox="0 0 24 24"><path d="M3 6h13v2H3zm0 5h13v2H3zm0 5h9v2H3zm15-5v8l5-4z" /></svg>
            </button>
          )}
          <button type="button" onClick={() => p.setBig(!p.big)} aria-label={p.big ? 'Back to the small player' : 'Open the turntable'}>
            {p.big
              ? <svg viewBox="0 0 24 24"><path d="M9 4h2v7H4V9h3.6L3 4.4 4.4 3 9 7.6zm6 16h-2v-7h7v2h-3.6l4.6 4.6-1.4 1.4-4.6-4.6z" /></svg>
              : <svg viewBox="0 0 24 24"><path d="M4 4h7v2H7.4l4.6 4.6-1.4 1.4L6 7.4V11H4zm16 16h-7v-2h3.6L12 13.4l1.4-1.4 4.6 4.6V13h2z" /></svg>}
          </button>
          <button type="button" onClick={p.close} aria-label="Close the player">
            <svg viewBox="0 0 24 24"><path d="M6.4 5 12 10.6 17.6 5 19 6.4 13.4 12l5.6 5.6-1.4 1.4-5.6-5.6L6.4 19 5 17.6 10.6 12 5 6.4z" /></svg>
          </button>
        </div>
      </div>
      {p.big && p.progress.duration > 0 && (
        <div className="np-progress">
          <span className="np-bar"><span style={{ width: `${Math.min(100, (p.progress.position / p.progress.duration) * 100)}%` }} /></span>
          <span className="np-time">{clock(p.progress.position)} / {clock(p.progress.duration)}</span>
        </div>
      )}
      <div className={`player-embed spotify${source === 'spotify' ? '' : ' off'}`}><div ref={spEl} /></div>
      <div className={`player-embed youtube${source === 'youtube' ? '' : ' off'}`}><div ref={ytEl} /></div>
      {source === 'spotify' && !playing && (
        <p className="player-hint">
          {nudging ? 'Press the play button in the Spotify player above.' : 'Press play in the Spotify player. Full songs need Spotify Premium, logged in on this browser (on a computer); others hear previews.'}
        </p>
      )}
      {(open || p.big) && queue.length > 1 && (
        <ol className="player-queue">
          {queue.map((q, i) => (
            <li key={q.key} className={i === index ? 'on' : ''}>
              <button type="button" onClick={() => p.setIndex(i)}>
                <span className="q-title">{q.title}</span>
                <span className="q-artist">{q.artist}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
      </div>
    </aside>
  );
}

/** A play button for a release card or page; fetches the tracklist when it isn't loaded yet. */
export function PlayRelease({ release, label = 'Play', className = '' }) {
  const p = usePlayer();
  const [busy, setBusy] = useState(false);
  const isCurrent = p.current?.href === `/releases/${release.slug}`;
  if (release.playable === 0 && !release.spotify_url && !release.tracks) return null;
  const pausing = isCurrent && p.playing;
  return (
    <button
      type="button"
      className={`play-btn ${className}${pausing ? ' on' : ''}`}
      disabled={busy}
      aria-label={`${pausing ? 'Pause' : isCurrent ? 'Resume' : label || 'Play'}: ${release.title}`}
      onClick={async (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (isCurrent) { p.toggle(); return; }
        let rel = release;
        if (!rel.tracks) {
          setBusy(true);
          rel = await fetch(`/api/public/releases/${release.slug}`).then((r) => r.json()).finally(() => setBusy(false));
        }
        p.play(releaseQueue(rel));
      }}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">{pausing ? <path d="M7 5h4v14H7zm6 0h4v14h-4z" /> : <path d="M8 5v14l11-7z" />}</svg>
      {label && <span>{pausing ? 'Pause' : isCurrent ? 'Resume' : label}</span>}
    </button>
  );
}
