import { Link, useParams } from 'react-router-dom';
import { BattleRow, BigMatchup, SideNames, Status, fmtDate, useApi, useTitle } from './shared.jsx';

const FORMAT = { '2v2': '2 on 2', '3v3': '3 on 3', multi: 'Multi-way battle', other: 'Uneven teams' };

export default function Battle() {
  const { id } = useParams();
  const state = useApi(`/battles/${id}`);
  const b = state.data;
  const title = b ? b.sides.map((s) => s.members.map((m) => m.name).join(' & ')).join(' vs ') : null;
  useTitle(title);
  if (!b) return <Status state={state} notFound="This battle isn't in the archive." />;

  const winner = b.winner_side && b.sides.find((s) => s.side === b.winner_side);

  return (
    <article className="battle">
      <BigMatchup battle={b} />
      <p className="battle-meta">
        {b.league && <Link to={`/leagues/${b.league_slug}`}>{b.league}</Link>}
        {b.league && b.battle_date && ', '}
        {fmtDate(b.battle_date)}
        {FORMAT[b.format] && <>. {FORMAT[b.format]}</>}
      </p>

      {b.youtube_video_id && (
        <div className="player">
          <iframe
            src={`https://www.youtube-nocookie.com/embed/${b.youtube_video_id}`}
            title={b.video_title || title}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            referrerPolicy="strict-origin-when-cross-origin"
            allowFullScreen
          />
        </div>
      )}

      {winner && (
        <p className="result">
          Won by <SideNames members={winner.members} />.{' '}
          {b.result_source_url && <a href={b.result_source_url} target="_blank" rel="noreferrer">Source</a>}
        </p>
      )}

      {b.youtube_video_id && (
        <p className="yt-link">
          <a href={`https://www.youtube.com/watch?v=${b.youtube_video_id}`} target="_blank" rel="noreferrer">Open on YouTube</a>
        </p>
      )}

      {b.rematches.length > 0 && (
        <section>
          <h2 className="section-title">Other battles between them</h2>
          <ul className="blist">{b.rematches.map((r) => <BattleRow key={r.id} battle={r} />)}</ul>
        </section>
      )}
    </article>
  );
}
