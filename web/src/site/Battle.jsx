import { Link, useParams } from 'react-router-dom';
import { BattleCard, BigMatchup, Rail, SideNames, Status, fmtDate, matchupText, useApi, useTitle } from './shared.jsx';

const FORMAT = { '2v2': '2 on 2', '3v3': '3 on 3', multi: 'Multi-way battle', other: 'Uneven teams' };

export default function Battle() {
  const { id } = useParams();
  const state = useApi(`/battles/${id}`);
  const b = state.data;
  useTitle(b ? matchupText(b) : null);
  if (!b) return <Status state={state} notFound="This battle isn't in the archive." />;
  const winner = b.winner_side && b.sides.find((s) => s.side === b.winner_side);

  return (
    <article className="stack narrow-top">
      {b.youtube_video_id && (
        <div className="theater">
          <div className="player">
            <iframe
              src={`https://www.youtube-nocookie.com/embed/${b.youtube_video_id}?rel=0`}
              title={b.video_title || matchupText(b)}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              referrerPolicy="strict-origin-when-cross-origin"
              allowFullScreen
            />
          </div>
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
              Won by <SideNames members={winner.members} />.{' '}
              {b.result_source_url && <a href={b.result_source_url} target="_blank" rel="noreferrer">Source</a>}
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
