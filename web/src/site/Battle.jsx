import { useEffect, useMemo, useRef } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { getYouTube, usePlayer } from './player.jsx';
import { BattleCard, BigMatchup, Rail, SideNames, Status, fmtDate, matchupText, useApi, useTitle } from './shared.jsx';

import { FullTranscript, HighlightLines, PopupLine, RoundBar, TranscriptOptions, useCurrentLine, useTranscriptOptions, useTurns } from './Transcript.jsx';

const NONE = [];
const FORMAT = { '2v2': '2 on 2', '3v3': '3 on 3', multi: 'Multi-way battle', other: 'Uneven teams' };

export default function Battle() {
  const { id } = useParams();
  const state = useApi(`/battles/${id}`);
  const b = state.data;
  useTitle(b ? matchupText(b) : null);
  const video = useRef(null);
  const player = useRef(null); // the YouTube player, once it answers
  const [params] = useSearchParams();
  const startAt = useRef(0);
  startAt.current = Math.max(0, Number(params.get('t')) || 0); // links from line search
  const lines = useApi(`/battles/${id}/transcript`).data?.lines ?? NONE;
  const turns = useTurns(lines);
  const [options, setOptions] = useTranscriptOptions();
  const has = lines.length > 0;
  const live = has && options.view === 'live' ? options.live : null;
  const index = useCurrentLine(lines, player);
  const names = useMemo(() => Object.fromEntries((b?.sides ?? []).map((s) => [s.side, s.members.map((m) => m.name).join(' & ')])), [b]);
  const seek = (at) => {
    player.current?.seekTo?.(at, true);
    player.current?.playVideo?.();
    video.current?.scrollIntoView({ block: 'nearest' });
  };
  const music = usePlayer();
  const pauseMusic = useRef(music?.pauseForVideo);
  pauseMusic.current = music?.pauseForVideo;

  // Listen to the embedded video (it keeps working without this): when the battle starts
  // playing, pause any music so the two don't play over each other.
  useEffect(() => {
    const el = video.current;
    if (!el) return undefined;
    let gone = false;
    getYouTube().then((YT) => {
      if (gone || !el.isConnected) return;
      // Attach to the existing iframe (not destroyed later: that would remove the iframe React owns).
      new YT.Player(el, { events: { onReady: (e) => { if (gone) return; player.current = e.target; if (startAt.current) e.target.seekTo(startAt.current, true); }, onStateChange: (e) => { if (e.data === 1) pauseMusic.current?.(); } } }); // eslint-disable-line no-new
    }).catch(() => {});
    return () => { gone = true; player.current = null; };
  }, [b?.youtube_video_id]);

  if (!b) return <Status state={state} notFound="This battle isn't in the archive." />;
  const winner = b.winner_side && b.sides.find((s) => s.side === b.winner_side);

  return (
    <article className="stack narrow-top">
      {b.youtube_video_id && (
        <div className={`theater${live === 'highlight' ? ' with-side' : live === 'popup' ? ' with-popup' : ''}`}>
          <div className="player">
            <iframe
              key={b.youtube_video_id}
              ref={video}
              src={`https://www.youtube-nocookie.com/embed/${b.youtube_video_id}?rel=0&enablejsapi=1&origin=${encodeURIComponent(window.location.origin)}`}
              title={b.video_title || matchupText(b)}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              referrerPolicy="strict-origin-when-cross-origin"
              allowFullScreen
            />
          </div>
          {live === 'highlight' && <HighlightLines lines={lines} turns={turns} index={index} names={names} rounds={options.rounds} onSeek={seek} />}
          {live === 'popup' && <PopupLine lines={lines} index={index} names={names} rounds={options.rounds} />}
        </div>
      )}
      {b.youtube_video_id && has && (
        <div className="tr-tools">
          <TranscriptOptions options={options} set={setOptions} />
          {options.rounds && options.view !== 'off' && <RoundBar lines={lines} index={index} onSeek={seek} />}
        </div>
      )}

      <header className="battle-head">
        <BigMatchup battle={b} size="lg" />
        <div className="battle-info">
          <p className="meta-pills">
            {b.league && <Link className="pill" to={`/leagues/${b.league_slug}`}>{b.league}</Link>}
            {b.battle_date && <span className="pill">{fmtDate(b.battle_date)}</span>}
            {FORMAT[b.format] && <span className="pill">{FORMAT[b.format]}</span>}
          </p>
          {winner && (
            <p className="result">
              Won by <SideNames members={winner.members} />{b.votes ? `, ${b.votes}` : ''}.{' '}
              {b.result_source_url && <a href={b.result_source_url} target="_blank" rel="noreferrer">{b.result_auto ? 'Hear the decision' : 'Source'}</a>}
              {b.result_auto && <span className="tr-note"> Read from the video by AI.</span>}
            </p>
          )}
          <p className="fix-links">
            {b.sides.length === 2 && b.sides.every((s) => s.members.length === 1) && (
              <Link to={`/compare?a=${b.sides[0].members[0].slug}&b=${b.sides[1].members[0].slug}`}>Head to head</Link>
            )}
            {!b.winner_side && b.sides.length >= 2 && <Link to={`/submit?type=result&battle=${b.id}`}>Know who won?</Link>}
            <Link to={`/submit?type=other&battle=${b.id}`}>Report a problem</Link>
          </p>
          {b.youtube_video_id && (
            <a className="btn ghost small" href={`https://www.youtube.com/watch?v=${b.youtube_video_id}`} target="_blank" rel="noreferrer">
              Open on YouTube
            </a>
          )}
        </div>
      </header>

      {b.summary && (
        <div className="battle-summary">
          <p>{b.summary}</p>
          <p>Summary written by AI from the transcript.</p>
        </div>
      )}

      {has && options.view === 'full' && <FullTranscript lines={lines} turns={turns} index={index} names={names} rounds={options.rounds} onSeek={seek} />}

      {b.rematches.length > 0 && (
        <Rail title="Other battles between them">
          {b.rematches.map((r) => <BattleCard key={r.id} battle={r} />)}
        </Rail>
      )}
      {b.related.length > 0 && (
        <Rail title="More with these emcees">
          {b.related.map((r) => <BattleCard key={r.id} battle={r} />)}
        </Rail>
      )}
    </article>
  );
}
