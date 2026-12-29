import { Link, useParams, useSearchParams } from 'react-router-dom';
import { Mentions } from './Mentions.jsx';
import { ReleaseCard } from './Music.jsx';
import { BattleCard, Status, Thumb, compact, n, useApi, useTitle, year } from './shared.jsx';

const LINKS = [['facebook', 'Facebook'], ['instagram', 'Instagram'], ['youtube', 'YouTube'], ['spotify', 'Spotify'], ['tiktok', 'TikTok'], ['x', 'X']];

export default function Emcee() {
  const { slug } = useParams();
  const state = useApi(`/emcees/${slug}`);
  const [params, setParams] = useSearchParams();
  // Several leagues can be picked: ?league=fliptop,sunugan
  const leaguesOn = (params.get('league') || '').split(',').filter(Boolean);
  const setLeagues = (list) => {
    const next = new URLSearchParams(params);
    if (list.length) next.set('league', list.join(',')); else next.delete('league');
    setParams(next, { replace: true, preventScrollReset: true });
  };
  const toggleLeague = (slug) => setLeagues(leaguesOn.includes(slug) ? leaguesOn.filter((x) => x !== slug) : [...leaguesOn, slug]);
  const e = state.data;
  useTitle(e?.name);
  if (!e) return <Status state={state} notFound="No emcee by that name is in the archive." />;

  const { stats } = e;
  const span = stats.first && stats.last
    ? (year(stats.first) === year(stats.last) ? year(stats.first) : `${year(stats.first)} to ${year(stats.last)}`)
    : null;
  const latest = e.battles[0];

  const shown = leaguesOn.length ? e.battles.filter((b) => leaguesOn.includes(b.league_slug)) : e.battles;
  const pickedNames = stats.leagues.filter((l) => leaguesOn.includes(l.slug)).map((l) => l.name);
  // Record follows the league filter. One-on-one battles with a known result only.
  const counted = shown.filter((b) => b.result && b.format === '1v1');
  const wins = counted.filter((b) => b.result === 'W').length;
  const record = counted.length ? { wins, losses: counted.length - wins } : null;
  const byYear = [];
  for (const b of shown) {
    const y = year(b.battle_date) || 'Undated';
    if (byYear.at(-1)?.year !== y) byYear.push({ year: y, battles: [] });
    byYear.at(-1).battles.push(b);
  }

  return (
    <article>
      <header className="profile">
        <div className="profile-bg" aria-hidden="true">
          {latest && <Thumb videoId={latest.youtube_video_id} src={latest.thumbnail_url} size="max" label="" />}
        </div>
        <div className={e.photo_url ? 'profile-body has-photo' : 'profile-body'}>
          {e.photo_url && (
            <figure className="profile-photo">
              <img src={e.photo_url} alt={e.name} />
              {e.photo_credit && <figcaption>Photo: {e.photo_credit}</figcaption>}
            </figure>
          )}
          <div className="profile-main">
          <h1 className="profile-name">{e.name}</h1>
          {(e.hometown || e.active_since) && (
            <p className="profile-origin">
              {[e.hometown && `From ${[e.hometown, e.region].filter(Boolean).join(', ')}`, e.active_since && `Battling since ${e.active_since}`].filter(Boolean).join('. ')}
            </p>
          )}
          {e.aliases?.length > 0 && <p className="aliases">Also written as {e.aliases.join(', ')}</p>}
          <p className="fix-links">
            <Link to={`/compare?a=${e.slug}${e.opponents[0] ? `&b=${e.opponents[0].slug}` : ''}`}>Compare with another emcee</Link>
            <Link to={`/submit?type=name&emcee=${e.slug}`}>Fix this name</Link>
          </p>
          <dl className="facts">
            <div><dt>Battles</dt><dd>{n(stats.battles)}</dd></div>
            {span && <div><dt>Active</dt><dd>{span}</dd></div>}
            {stats.views > 0 && <div><dt>Total views</dt><dd title={`${n(stats.views)} views`}>{compact(stats.views)}</dd></div>}
            {record && (
              <div className="record" title="One-on-one battles with a known result. Royal Rumbles and Dos por Dos don't count.">
                <dt>Record</dt>
                <dd><span className="w">{record.wins}</span><span className="dash">–</span><span className="l">{record.losses}</span></dd>
              </div>
            )}
          </dl>
          {stats.leagues.length > 1 ? (
            <div className="meta-pills" role="group" aria-label="Show battles from">
              <button type="button" className={!leaguesOn.length ? 'pill on' : 'pill'} aria-pressed={!leaguesOn.length} onClick={() => setLeagues([])}>
                All leagues <span>{n(stats.battles)}</span>
              </button>
              {stats.leagues.map((l) => (
                <button key={l.slug} type="button" className={leaguesOn.includes(l.slug) ? 'pill on' : 'pill'} aria-pressed={leaguesOn.includes(l.slug)} onClick={() => toggleLeague(l.slug)}>
                  {l.name} <span>{n(l.battles)}</span>
                </button>
              ))}
            </div>
          ) : (
            <p className="meta-pills">
              {stats.leagues.map((l) => <span key={l.slug} className="pill">{l.name} <span>{n(l.battles)}</span></span>)}
            </p>
          )}
          {e.bio && <div className="profile-bio">{e.bio.split(/\n\s*\n/).map((para, i) => <p key={i}>{para}</p>)}</div>}
          {!e.bio && e.auto_bio && <div className="profile-bio"><p>{e.auto_bio}</p></div>}
          {Object.keys(e.links || {}).length > 0 && (
            <p className="profile-links">
              {LINKS.filter(([k]) => e.links[k]).map(([k, label]) => (
                <a key={k} href={e.links[k]} target="_blank" rel="noreferrer me">{label}</a>
              ))}
            </p>
          )}
          </div>
        </div>
      </header>

      <div className="stack">
        {e.opponents.length > 0 && (
          <section>
            <h2 className="section-title">Faced most</h2>
            <p className="meta-pills">
              {e.opponents.map((o) => (
                <Link key={o.slug} className="pill" to={`/emcees/${o.slug}`}>{o.name} <span>{o.times}×</span></Link>
              ))}
            </p>
          </section>
        )}

        {e.music && (e.music.releases.length > 0 || e.music.features.length > 0 || e.music.crews.length > 0 || e.music.worked_with?.length > 0) && (
          <section className="emcee-music">
            <h2 className="section-title">Music</h2>
            {e.music.crews.length > 0 && (
              <p className="meta-pills">
                {e.music.crews.map((c) => <Link key={c.slug} className="pill" to={`/crews/${c.slug}`}>{c.name}{c.role && <span>{c.role}</span>}</Link>)}
              </p>
            )}
            {e.music.releases.length > 0 && (
              <div className="release-grid">{e.music.releases.map((r) => <ReleaseCard key={r.slug} release={r} />)}</div>
            )}
            {e.music.features.length > 0 && (
              <>
                <h3 className="subhead">Featured on</h3>
                <ul className="features">
                  {e.music.features.map((f) => (
                    <li key={`${f.release_slug}-${f.position}`}>
                      <Link to={`/releases/${f.release_slug}`}>
                        {f.cover ? <img src={f.cover} alt="" loading="lazy" /> : <span className="f-blank" />}
                        <span>
                          <strong>{f.title}</strong>
                          <span>{f.release_artist}, {f.release_title}{f.year ? ` (${f.year})` : ''}</span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {e.music.worked_with?.length > 0 && (
              <>
                <h3 className="subhead">Worked with</h3>
                <ul className="worked">
                  {e.music.worked_with.map((w) => (
                    <li key={w.slug}>
                      <Link to={w.battles ? `/compare?a=${e.slug}&b=${w.slug}` : `/emcees/${w.slug}`} className={w.battles ? 'rival' : ''}>
                        <span className="w-photo">{w.photo_url ? <img src={w.photo_url} alt="" loading="lazy" /> : w.name[0]}</span>
                        <span className="w-body">
                          <strong>{w.name}</strong>
                          <span>{w.tracks} {w.tracks === 1 ? 'track' : 'tracks'} together</span>
                          {w.battles > 0 && <span className="w-battled">Also battled{w.first_battle_year ? ` in ${w.first_battle_year}` : ''}</span>}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        )}

        <Mentions kind="emcee" slug={e.slug} />

        <section>
          <h2 className="section-title">
            Battle history{pickedNames.length > 0 && <span className="filter-note"> in {pickedNames.length === 1 ? pickedNames[0] : `${pickedNames.slice(0, -1).join(', ')} and ${pickedNames.at(-1)}`}</span>}
          </h2>
          {shown.length === 0 && <p className="status">No battles in {leaguesOn.length > 1 ? 'these leagues' : 'this league'}.</p>}
          {byYear.map((g) => (
            <div key={g.year} className="year-block">
              <h3 className="year">{g.year}</h3>
              <div className="grid">
                {g.battles.map((b) => <BattleCard key={b.id} battle={b} focus={e.slug} showLeague={stats.leagues.length > 1 && leaguesOn.length !== 1} />)}
              </div>
            </div>
          ))}
        </section>
      </div>
    </article>
  );
}
