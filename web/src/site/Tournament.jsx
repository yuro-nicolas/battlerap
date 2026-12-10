import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { Status, Thumb, n, useApi, useTitle } from './shared.jsx';

function TeamNames({ members, linked = true }) {
  return members.map((m, i) => (
    <span key={m.name}>
      {i > 0 && <span className="amp"> &amp; </span>}
      {linked && m.slug ? <Link to={`/emcees/${m.slug}`}>{m.name}</Link> : m.name}
    </span>
  ));
}

/** One box in the bracket: the battle's thumbnail (when the video is in the archive) and both sides. */
function Match({ match, final }) {
  const [a, b] = match.sides;
  const decided = match.sides.some((s) => s?.winner);
  const side = (s) => (
    <span className={`m-side${s?.winner ? ' won' : ''}${decided && s && !s.winner ? ' lost' : ''}`}>
      {s ? <span className="m-name">{s.members.map((m) => m.name).join(' & ')}</span> : <span className="m-name tbd">To be decided</span>}
      {s?.winner && <svg className="m-check" viewBox="0 0 24 24" aria-label="Winner"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>}
    </span>
  );
  const body = (
    <>
      {match.battle && (
        <span className="m-thumb">
          <Thumb videoId={match.battle.youtube_video_id} src={match.battle.thumbnail_url} label="" />
          <span className="m-play" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z" /></svg></span>
        </span>
      )}
      {side(a)}
      {side(b)}
    </>
  );
  const cls = `match${final ? ' final' : ''}${match.battle ? ' has-video' : ''}`;
  if (match.battle) {
    const label = [a, b].filter(Boolean).map((s) => s.name).join(' vs ');
    return <Link to={`/battles/${match.battle.id}`} className={cls} aria-label={`Watch ${label}`}>{body}</Link>;
  }
  return <div className={cls}>{body}</div>;
}

/** Wide screens: rounds side by side with connector lines. Phones: pick a round, matches stack. */
function Bracket({ rounds }) {
  const firstFilled = rounds.findIndex((r) => r.matches.some((m) => m.sides.some(Boolean)));
  const [active, setActive] = useState(firstFilled === -1 ? rounds.length - 1 : firstFilled);
  useEffect(() => { setActive(firstFilled === -1 ? rounds.length - 1 : firstFilled); }, [rounds, firstFilled]);

  return (
    <div className="bracket-wrap">
      <div className="round-picker" role="tablist" aria-label="Round">
        {rounds.map((r, i) => (
          <button key={r.round} type="button" role="tab" aria-selected={i === active} className={i === active ? 'chip on' : 'chip'} onClick={() => setActive(i)}>
            {r.label}
          </button>
        ))}
      </div>
      <div className="bracket" style={{ '--rounds': rounds.length }}>
        {rounds.map((r, i) => (
          <section key={r.round} className={`b-round${i === active ? ' active' : ''}`} aria-label={r.label}>
            <h3 className="b-round-title">{r.label}</h3>
            <div className="b-col">
              {r.round === 1 ? (
                <div className="b-slot only"><Match match={r.matches[0]} final /></div>
              ) : (
                Array.from({ length: r.matches.length / 2 }, (_, k) => (
                  <div key={k} className="b-pair">
                    <div className="b-slot"><Match match={r.matches[2 * k]} /></div>
                    <div className="b-slot"><Match match={r.matches[2 * k + 1]} /></div>
                  </div>
                ))
              )}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

export function BackLink({ to, label }) {
  const navigate = useNavigate();
  const location = useLocation();
  return (
    <Link
      to={to}
      className="back"
      onClick={(e) => {
        if (location.key !== 'default') {
          e.preventDefault();
          navigate(-1);
        }
      }}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
      {label}
    </Link>
  );
}

export default function Tournament() {
  const { slug } = useParams();
  const state = useApi(`/tournaments/${slug}`);
  const t = state.data;
  const title = t ? `${t.event || t.name} ${t.event ? '' : t.year}`.trim() : null;
  useTitle(title);
  if (!t) return <Status state={state} notFound="That tournament isn't in the archive." />;

  const c = t.champion;
  const solo = c && c.members.length === 1 ? c.members[0] : null;
  const otherTitles = c ? c.titles.filter((x) => !(x.series === t.series && x.year === t.year && (x.event ?? null) === (t.event ?? null))) : [];
  const hasBracket = t.rounds.some((r) => r.matches.some((m) => m.sides.some(Boolean)));

  return (
    <article className="stack narrow-top tournament">
      <header className="t-head">
        <BackLink to={`/leagues/${t.league_slug}?view=tournaments`} label={t.league} />
        <h1 className="page-title">{t.event || t.name} <span className="t-head-year">{t.year}</span></h1>
        <p className="count-line">
          <Link to={`/leagues/${t.league_slug}`}>{t.league}</Link>, {t.size}-slot bracket
          {t.status === 'ongoing' && <>, <span className="live">Ongoing</span></>}
        </p>
      </header>

      {c && (
        <section className="winner" aria-label="Champion">
          <div className="winner-media">
            <Thumb videoId={c.cover?.youtube_video_id} src={c.cover?.thumbnail_url} label={c.name} />
          </div>
          <div className="winner-body">
            <p className="winner-label">
              <svg className="trophy" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4h10v4a5 5 0 0 1-10 0z" /><path d="M7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3M10 14h4v3h-4zM8 20h8" /></svg>
              {t.event || t.name} {t.year} champion
            </p>
            <h2 className="winner-name"><TeamNames members={c.members} /></h2>
            {c.runner_up && <p className="winner-line">Beat <TeamNames members={c.runner_up} /> in the final.</p>}
            <dl className="facts">
              {c.league_battles > 0 && <div><dt>Battles in {t.league}</dt><dd>{n(c.league_battles)}</dd></div>}
              <div><dt>{t.league} titles</dt><dd>{c.titles.length}</dd></div>
            </dl>
            {otherTitles.length > 0 && (
              <p className="meta-pills">
                {otherTitles.map((x) => <span key={`${x.series}-${x.year}-${x.event ?? ''}`} className="pill">{x.event || x.series} {x.event ? '' : x.year}</span>)}
              </p>
            )}
            {solo?.slug && <Link to={`/emcees/${solo.slug}`} className="btn ghost small">Full profile and battles</Link>}
          </div>
        </section>
      )}

      <section>
        <h2 className="section-title">Bracket</h2>
        {hasBracket ? <Bracket rounds={t.rounds} /> : <p className="status">The bracket for this tournament hasn't been added yet.</p>}
      </section>
    </article>
  );
}
