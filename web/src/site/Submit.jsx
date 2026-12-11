import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { matchupText, useApi, useTitle } from './shared.jsx';

const GENERAL = [
  ['battle', 'Missing battle'],
  ['event', 'Event'],
  ['music', 'Music'],
  ['other', 'Something else'],
];

const HEADINGS = {
  battle: ['Send a missing battle', 'Know a battle that isn’t here yet? Paste its YouTube link.'],
  music: ['Suggest music', 'A crew, group or label, or a record by battle emcees that isn’t on the site yet.'],
  removal: ['Request a removal', 'For leagues, emcees and photographers. Say what should come down and why; it’s handled by hand.'],
  event: ['Send an event', 'An upcoming show, or one that isn’t on record. A link to the league’s post helps it go up faster.'],
  result: ['Who won?', 'Pick the winner. Results are checked against the video or the league before they show up.'],
  name: ['Fix a name', 'Spelled wrong, or the emcee goes by something else now? Tell us the right name.'],
  other: ['Tell us what to fix', 'Wrong date, wrong league, a duplicate, anything else. Every message is read.'],
};

function Field({ label, hint, children }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export default function Submit() {
  const [params, setParams] = useSearchParams();
  const type = HEADINGS[params.get('type')] ? params.get('type') : 'battle';
  const battleId = params.get('battle');
  const emceeSlug = params.get('emcee');
  const battle = useApi((type === 'result' || type === 'other') && battleId ? `/battles/${battleId}` : null);
  const emcee = useApi(type === 'name' && emceeSlug ? `/emcees/${emceeSlug}` : null);
  const leagues = useApi(type === 'battle' || type === 'event' ? '/leagues' : null);
  const [form, setForm] = useState({});
  const [state, setState] = useState({ busy: false, error: '', sent: false, existing: null });
  useTitle(HEADINGS[type][0]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const b = battle.data;
  const e = emcee.data;
  // A result or name fix needs to know which battle or emcee it's about.
  const missingTarget = (type === 'result' && !battleId) || (type === 'name' && !emceeSlug);

  async function send(ev) {
    ev.preventDefault();
    setState({ busy: true, error: '', sent: false, existing: null });
    const body = { ...form, ...(type === 'music' && { kind: form.kind || 'release' }), type, battle_id: battleId || undefined, emcee: emceeSlug || undefined, page: type === 'removal' ? form.page : type === 'other' && !battleId ? window.location.href : undefined };
    try {
      const res = await fetch('/api/public/submissions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setState({ busy: false, error: data.error || 'That didn’t go through. Try again.', sent: false, existing: data.battleId ?? null });
        return;
      }
      setState({ busy: false, error: '', sent: true, existing: null });
    } catch {
      setState({ busy: false, error: 'No connection. Check your internet and try again.', sent: false, existing: null });
    }
  }

  const [title, intro] = HEADINGS[type];
  if (state.sent) {
    return (
      <article className="submit narrow-top">
        <h1 className="submit-title">Sent. Thank you.</h1>
        <p className="submit-intro">It’s checked by hand before it shows up on the site, usually within a few days.</p>
        <p className="submit-actions">
          {b ? <Link className="btn primary small" to={`/battles/${b.id}`}>Back to the battle</Link>
            : e ? <Link className="btn primary small" to={`/emcees/${e.slug}`}>Back to {e.name}</Link>
              : <Link className="btn primary small" to="/">Back to home</Link>}
          {type === 'battle' && (
            <button className="btn ghost small" onClick={() => { setForm({}); setState({ busy: false, error: '', sent: false, existing: null }); }}>
              Send another battle
            </button>
          )}
        </p>
      </article>
    );
  }

  return (
    <article className="submit narrow-top">
      {!battleId && !emceeSlug && (
        <nav className="submit-tabs" aria-label="What are you sending?">
          {GENERAL.map(([key, label]) => (
            <button key={key} type="button" aria-pressed={type === key} className={type === key ? 'on' : ''}
              onClick={() => { setParams({ type: key }, { replace: true }); setState({ busy: false, error: '', sent: false, existing: null }); }}>
              {label}
            </button>
          ))}
        </nav>
      )}
      <h1 className="submit-title">{title}</h1>
      <p className="submit-intro">{intro}</p>

      {missingTarget ? (
        <p className="status">Open the {type === 'result' ? 'battle' : 'emcee'}’s page and use the link there.</p>
      ) : (
        <form className="submit-form" onSubmit={send}>
          {b && <p className="submit-about">About <Link to={`/battles/${b.id}`}>{matchupText(b)}</Link></p>}

          {type === 'battle' && (
            <>
              <Field label="YouTube link">
                <input type="url" required value={form.url || ''} onChange={set('url')} placeholder="https://www.youtube.com/watch?v=…" inputMode="url" />
              </Field>
              <Field label="Who’s battling? (optional)" hint="Like “Emcee A vs Emcee B”. Use & for teams.">
                <input value={form.names || ''} onChange={set('names')} maxLength={200} />
              </Field>
              <Field label="League (optional)">
                <select value={form.league || ''} onChange={set('league')}>
                  <option value="">Not sure, or not listed</option>
                  {(leagues.data || []).map((l) => <option key={l.slug} value={l.slug}>{l.name}</option>)}
                </select>
              </Field>
            </>
          )}

          {type === 'event' && (
            <>
              <Field label="Event name">
                <input required value={form.name || ''} onChange={set('name')} maxLength={120} />
              </Field>
              <div className="field-row">
                <Field label="Date">
                  <input type="date" required value={form.date || ''} onChange={set('date')} />
                </Field>
                <Field label="City">
                  <input value={form.city || ''} onChange={set('city')} maxLength={120} placeholder="Quezon City" />
                </Field>
              </div>
              <Field label="Venue (optional)">
                <input value={form.venue || ''} onChange={set('venue')} maxLength={160} />
              </Field>
              <Field label="League (optional)">
                <select value={form.league || ''} onChange={set('league')}>
                  <option value="">Not sure, or not listed</option>
                  {(leagues.data || []).map((l) => <option key={l.slug} value={l.slug}>{l.name}</option>)}
                </select>
              </Field>
              <Field label="Link to the event post (optional)">
                <input type="url" value={form.source_url || ''} onChange={set('source_url')} placeholder="https://" inputMode="url" />
              </Field>
              <Field label="The card (optional)" hint="One matchup per line, like “Emcee A vs Emcee B”.">
                <textarea rows={5} value={form.card || ''} onChange={set('card')} maxLength={2000} />
              </Field>
            </>
          )}

          {type === 'music' && (
            <>
              <fieldset className="field">
                <legend className="field-label">What is it?</legend>
                <div className="submit-tabs inline">
                  {[['release', 'A record'], ['crew', 'A crew or label']].map(([k, label]) => (
                    <button key={k} type="button" aria-pressed={(form.kind || 'release') === k} className={(form.kind || 'release') === k ? 'on' : ''}
                      onClick={() => setForm((f) => ({ ...f, kind: k }))}>{label}</button>
                  ))}
                </div>
              </fieldset>
              <Field label={(form.kind || 'release') === 'crew' ? 'Name' : 'Title'}>
                <input required value={form.name || ''} onChange={set('name')} maxLength={160} />
              </Field>
              {(form.kind || 'release') === 'release' ? (
                <>
                  <div className="field-row">
                    <Field label="By">
                      <input required value={form.artist || ''} onChange={set('artist')} maxLength={200} placeholder="Artist or crew" />
                    </Field>
                    <Field label="Year (optional)">
                      <input inputMode="numeric" value={form.year || ''} onChange={set('year')} maxLength={4} />
                    </Field>
                  </div>
                  <Field label="Spotify or YouTube link (optional)">
                    <input type="url" value={form.link || ''} onChange={set('link')} placeholder="https://open.spotify.com/album/…" inputMode="url" />
                  </Field>
                </>
              ) : (
                <>
                  <Field label="Members (optional)" hint="One per line, as they’re known.">
                    <textarea rows={4} value={form.members || ''} onChange={set('members')} maxLength={1000} />
                  </Field>
                  <Field label="Link to their page (optional)">
                    <input type="url" value={form.link || ''} onChange={set('link')} placeholder="https://" inputMode="url" />
                  </Field>
                </>
              )}
            </>
          )}

          {type === 'result' && b && (
            <>
              <fieldset className="field">
                <legend className="field-label">Who won?</legend>
                <div className="winner-pick">
                  {b.sides.map((s, i) => (
                    <label key={s.side} className={`pick side-${i % 2 ? 'b' : 'a'}${Number(form.winner_side) === s.side ? ' on' : ''}`}>
                      <input type="radio" name="winner" required value={s.side} checked={Number(form.winner_side) === s.side} onChange={set('winner_side')} />
                      {s.members.map((m) => m.name).join(' & ')}
                    </label>
                  ))}
                </div>
              </fieldset>
              <Field label="Proof link (optional)" hint="Leave empty if the judges announce it in the video. Otherwise link the league’s post.">
                <input type="url" value={form.proof_url || ''} onChange={set('proof_url')} placeholder="https://" inputMode="url" />
              </Field>
            </>
          )}

          {type === 'name' && e && (
            <>
              <p className="submit-about">Shown now as <strong>{e.name}</strong></p>
              <Field label="Correct name">
                <input required value={form.new_name || ''} onChange={set('new_name')} maxLength={80} />
              </Field>
            </>
          )}

          {type === 'removal' && (
            <Field label="Which page or photo?" hint="Paste the Battlerap link, or describe it.">
              <input required value={form.page || ''} onChange={set('page')} maxLength={300} placeholder="https://battlerap.onrender.com/emcees/…" />
            </Field>
          )}
          <Field
            label={type === 'other' ? 'What should change?' : type === 'removal' ? 'What should be removed, and why?' : 'Anything else? (optional)'}
            hint={type === 'name' ? 'How do you know? A link to their page helps.' : null}
          >
            <textarea rows={type === 'other' || type === 'removal' ? 5 : 3} required={type === 'other' || type === 'removal'} value={form.note || ''} onChange={set('note')} maxLength={1000} />
          </Field>
          <Field label={type === 'removal' ? 'How to reach you' : 'Your name or Facebook (optional)'} hint={type === 'removal' ? 'An email or Facebook page, to confirm the request.' : 'Only used if there’s a question about what you sent.'}>
            <input required={type === 'removal'} value={form.contact || ''} onChange={set('contact')} maxLength={200} autoComplete="name" />
          </Field>
          <input className="trap" tabIndex={-1} autoComplete="off" aria-hidden="true" value={form.website || ''} onChange={set('website')} name="website" />

          {state.error && (
            <p className="form-error" role="alert">
              {state.error}{state.existing && <> <Link to={`/battles/${state.existing}`}>Open it</Link></>}
            </p>
          )}
          <button className="btn primary" disabled={state.busy}>{state.busy ? 'Sending…' : 'Send'}</button>
        </form>
      )}
    </article>
  );
}
