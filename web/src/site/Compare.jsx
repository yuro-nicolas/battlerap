import { useEffect, useId, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { BattleCard, Status, Thumb, compact, n, useApi, useTitle, year } from './shared.jsx';

/** Type-ahead box that picks one emcee. */
function EmceePicker({ label, current, exclude, onPick, side }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState([]);
  const [active, setActive] = useState(0);
  const listId = useId();
  const box = useRef(null);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) { setOptions([]); return undefined; }
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/public/search?q=${encodeURIComponent(term)}`, { signal: ctrl.signal })
        .then((r) => r.json())
        .then((d) => { setOptions((d.emcees || []).filter((e) => e.slug !== exclude).slice(0, 6)); setActive(0); })
        .catch(() => {});
    }, 180);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [q, exclude]);

  useEffect(() => {
    const close = (e) => { if (!box.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, []);

  const pick = (e) => { onPick(e.slug); setQ(''); setOpen(false); };
  return (
    <div className={`picker side-${side}`} ref={box}>
      <input
        role="combobox"
        aria-label={label}
        aria-expanded={open && options.length > 0}
        aria-controls={listId}
        aria-activedescendant={open && options[active] ? `${listId}-${active}` : undefined}
        value={q}
        placeholder={current ? `Change ${current}` : 'Type an emcee’s name'}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(i + 1, options.length - 1)); }
          if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
          if (e.key === 'Enter' && options[active]) { e.preventDefault(); pick(options[active]); }
          if (e.key === 'Escape') setOpen(false);
        }}
      />
      {open && options.length > 0 && (
        <ul className="picker-list" role="listbox" id={listId}>
          {options.map((o, i) => (
            <li key={o.slug} id={`${listId}-${i}`} role="option" aria-selected={i === active}
              className={i === active ? 'on' : ''} onPointerDown={(e) => { e.preventDefault(); pick(o); }} onMouseEnter={() => setActive(i)}>
              {o.name} <span>{n(o.battles)} {o.battles === 1 ? 'battle' : 'battles'}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const span = (s) => (s.first ? (year(s.first) === year(s.last) ? year(s.first) : `${year(s.first)} to ${year(s.last)}`) : 'Undated');
const rate = (r) => (r ? Math.round((r.wins / (r.wins + r.losses)) * 100) : null);

function Row({ label, a, b, aNum, bNum, title }) {
  const lead = aNum == null || bNum == null || aNum === bNum ? 0 : aNum > bNum ? 1 : 2;
  return (
    <div className="h2h-row" title={title}>
      <dd className={lead === 1 ? 'lead' : ''}>{a ?? 'None yet'}</dd>
      <dt>{label}</dt>
      <dd className={lead === 2 ? 'lead' : ''}>{b ?? 'None yet'}</dd>
    </div>
  );
}

function Results({ list }) {
  return (
    <span className="res-list">
      {list.map((x) => (
        <Link key={x.id} to={`/battles/${x.id}`} className={`res ${x.result === 'W' ? 'win' : x.result === 'L' ? 'loss' : 'none'}`}
          title={x.result === 'W' ? 'Won' : x.result === 'L' ? 'Lost' : 'No result on record'}>
          {x.result || '?'}
        </Link>
      ))}
    </span>
  );
}

export default function Compare() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const a = params.get('a') || '';
  const b = params.get('b') || '';
  const ready = a && b && a !== b;
  const state = useApi(ready ? `/compare?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}` : null);
  const single = useApi(!ready && (a || b) ? `/emcees/${encodeURIComponent(a || b)}` : null);
  const d = ready ? state.data : null;
  useTitle(d ? `${d.a.name} vs ${d.b.name}: head to head` : 'Head to head');

  const go = (na, nb) => navigate(`/compare?${new URLSearchParams({ ...(na && { a: na }), ...(nb && { b: nb }) })}`, { replace: true });
  const nameA = d?.a.name || (a && single.data?.slug === a ? single.data.name : '');
  const nameB = d?.b.name || (b && single.data?.slug === b ? single.data.name : '');

  const tally = d && d.meetings.reduce((t, m) => {
    if (m.format !== '1v1' || !m.result) t.open += 1;
    else if (m.result === 'W') t.a += 1;
    else t.b += 1;
    return t;
  }, { a: 0, b: 0, open: 0 });

  return (
    <article className="h2h narrow-top">
      <header className="h2h-head">
        <p className="h2h-kicker">Head to head</p>
        <div className="h2h-names">
          <div className="h2h-side side-a">
            {d ? <Link to={`/emcees/${d.a.slug}`} className="h2h-name">{d.a.name}</Link> : <span className="h2h-name">{nameA || 'Emcee 1'}</span>}
            <EmceePicker label="First emcee" side="a" current={nameA} exclude={b} onPick={(s) => go(s, b)} />
          </div>
          <span className="h2h-vs" aria-hidden="true">vs</span>
          <div className="h2h-side side-b">
            {d ? <Link to={`/emcees/${d.b.slug}`} className="h2h-name">{d.b.name}</Link> : <span className="h2h-name">{nameB || 'Emcee 2'}</span>}
            <EmceePicker label="Second emcee" side="b" current={nameB} exclude={a} onPick={(s) => go(a, s)} />
          </div>
        </div>
      </header>

      {!ready && <p className="status h2h-hint">Pick two emcees to see their numbers side by side, every time they met, and the opponents they share.</p>}
      {ready && !d && <Status state={state} notFound="One of these emcees isn't in the archive." />}

      {d && (
        <div className="h2h-body">
          <section className="h2h-faces" aria-hidden="true">
            {[d.a, d.b].map((p) => (
              <div key={p.slug} className="h2h-face">
                {p.photo_url
                  ? <img className="thumb photo" src={p.photo_url} alt="" />
                  : p.cover && <Thumb videoId={p.cover.youtube_video_id} src={p.cover.thumbnail_url} size="max" label="" />}
              </div>
            ))}
          </section>

          <dl className="h2h-table">
            <Row label="Battles" a={n(d.a.stats.battles)} b={n(d.b.stats.battles)} aNum={d.a.stats.battles} bNum={d.b.stats.battles} />
            <Row label="Record" title="One-on-one battles with a known result"
              a={d.a.stats.record && `${d.a.stats.record.wins}–${d.a.stats.record.losses}`}
              b={d.b.stats.record && `${d.b.stats.record.wins}–${d.b.stats.record.losses}`}
              aNum={d.a.stats.record?.wins} bNum={d.b.stats.record?.wins} />
            <Row label="Win rate" a={rate(d.a.stats.record) != null && `${rate(d.a.stats.record)}%`} b={rate(d.b.stats.record) != null && `${rate(d.b.stats.record)}%`}
              aNum={rate(d.a.stats.record)} bNum={rate(d.b.stats.record)} />
            <Row label="Total views" a={compact(d.a.stats.views)} b={compact(d.b.stats.views)} aNum={d.a.stats.views} bNum={d.b.stats.views} />
            <Row label="Active" a={span(d.a.stats)} b={span(d.b.stats)} />
            <Row label="Leagues" a={d.a.stats.leagues.map((l) => l.name).join(', ') || null} b={d.b.stats.leagues.map((l) => l.name).join(', ') || null} />
          </dl>

          <section>
            <h2 className="section-title">Against each other</h2>
            {d.meetings.length === 0 ? (
              <p className="status">They haven’t battled each other{d.teammates ? `, but they’ve teamed up ${d.teammates === 1 ? 'once' : `${d.teammates} times`}` : ''}.</p>
            ) : (
              <>
                <p className="h2h-tally">
                  Met {d.meetings.length === 1 ? 'once' : `${d.meetings.length} times`}.
                  {(tally.a > 0 || tally.b > 0) && <> <b className="a">{d.a.name} {tally.a}</b>, <b className="b">{d.b.name} {tally.b}</b>.</>}
                  {tally.open > 0 && <> {tally.open} without a one-on-one result.</>}
                </p>
                <div className="grid">{d.meetings.map((m) => <BattleCard key={m.id} battle={m} />)}</div>
              </>
            )}
          </section>

          {d.on_record?.length > 0 && (
            <section>
              <h2 className="section-title">On record together</h2>
              <p className="status">
                {d.meetings.length > 0 ? 'They battled each other and share ' : 'They share '}
                {d.on_record.length === 1 ? 'one track' : `${d.on_record.length} tracks`}.
              </p>
              <ul className="features">
                {d.on_record.map((t) => (
                  <li key={`${t.release_slug}-${t.position}`}>
                    <Link to={`/releases/${t.release_slug}`}>
                      {t.cover ? <img src={t.cover} alt="" loading="lazy" /> : <span className="f-blank" />}
                      <span>
                        <strong>{t.title}</strong>
                        <span>{t.release_artist}, {t.release_title}{t.year ? ` (${t.year})` : ''}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {d.common.length > 0 && (
            <section>
              <h2 className="section-title">Opponents they both faced</h2>
              <p className="status">Results from {d.a.name}’s side on the left and {d.b.name}’s on the right. Tap one to open the battle.</p>
              <ul className="common">
                {d.common.map((c) => (
                  <li key={c.slug}>
                    <Results list={c.a} />
                    <Link to={`/emcees/${c.slug}`} className="common-name">{c.name}</Link>
                    <Results list={c.b} />
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </article>
  );
}
