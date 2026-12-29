import { useEffect, useMemo, useRef, useState } from 'react';

const VIEWS = [['live', 'Live'], ['full', 'Full transcript'], ['off', 'Off']];
const clock = (s) => (s >= 3600 ? `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}` : `${Math.floor(s / 60)}`) + `:${String(s % 60).padStart(2, '0')}`;
const sideClass = (side) => (side === 1 ? 'a' : side === 2 ? 'b' : side ? 'x' : 'host');

/** The viewer's choice of transcript view, remembered in this browser. */
export function useTranscriptView() {
  const [view, setView] = useState(() => {
    try { const v = localStorage.getItem('transcript-view'); return VIEWS.some(([k]) => k === v) ? v : 'live'; } catch { return 'live'; }
  });
  const choose = (v) => {
    setView(v);
    try { localStorage.setItem('transcript-view', v); } catch { /* private window */ }
  };
  return [view, choose];
}

/** Index of the line being said now, read from the YouTube player. -1 before the first line. */
export function useCurrentLine(lines, player) {
  const [index, setIndex] = useState(-1);
  useEffect(() => {
    if (!lines.length) return undefined;
    const tick = () => {
      const t = player.current?.getCurrentTime?.();
      if (typeof t !== 'number') return;
      let lo = -1;
      for (let step = lines.length; step >= 1; step = Math.floor(step / 2)) while (lo + step < lines.length && lines[lo + step].at <= t + 0.2) lo += step;
      setIndex(lo);
    };
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [lines, player]);
  return index;
}

/** Runs of lines by the same side in the same round: the blocks of the timeline and the full view. */
export function useTurns(lines) {
  return useMemo(() => {
    const turns = [];
    lines.forEach((l, i) => {
      const last = turns.at(-1);
      // A short host interruption doesn't split an emcee's turn.
      if (last && (l.side === null || (l.side === last.side && l.round === last.round))) { last.count += 1; return; }
      turns.push({ side: l.side, round: l.round, start: i, count: 1 });
    });
    return turns;
  }, [lines]);
}

export function ViewPicker({ view, onChange }) {
  return (
    <div className="tr-views" role="group" aria-label="Transcript">
      {VIEWS.map(([key, label]) => <button key={key} type="button" className={`pill${view === key ? ' on' : ''}`} aria-pressed={view === key} onClick={() => onChange(key)}>{label}</button>)}
    </div>
  );
}

/** Who is rapping when. Click a block to jump there. */
export function Timeline({ lines, turns, index, names, onSeek }) {
  return (
    <div className="tr-timeline">
      {turns.filter((t) => t.side).map((t) => {
        const on = index >= t.start && index < t.start + t.count;
        const label = `${names[t.side] ?? 'Emcee'}, round ${t.round}`;
        return (
          <button key={t.start} type="button" title={label} aria-label={`Jump to ${label}`} aria-current={on || undefined}
            className={`${sideClass(t.side)}${on ? ' on' : ''}`} style={{ flexGrow: t.count }} onClick={() => onSeek(lines[t.start].at)}>
            <span>R{t.round}</span>
          </button>
        );
      })}
    </div>
  );
}

/** The bars around the current moment, each on its emcee's side. Sits beside the video, never on it. */
export function LiveLines({ lines, index, names, onSeek }) {
  const now = Math.max(0, index);
  const cur = lines[now];
  return (
    <aside className="tr-live" aria-label="Live transcript">
      <p className="tr-now">
        <span className={sideClass(cur.side)}>{cur.side ? names[cur.side] : 'Host'}</span>
        {cur.round > 0 && <span>Round {cur.round}</span>}
      </p>
      <div className="tr-stage">
        {lines.slice(Math.max(0, now - 2), now + 4).map((l) => (
          <button key={l.id} type="button" className={`tr-bar ${sideClass(l.side)}${index >= 0 && l === cur ? ' on' : ''}${[-2, 3].includes(lines.indexOf(l) - now) ? ' far' : ''}`} onClick={() => onSeek(l.at)}>{l.text}</button>
        ))}
      </div>
      <p className="tr-note">AI draft. It can mishear.</p>
    </aside>
  );
}

function FixForm({ line, onClose }) {
  const [text, setText] = useState(line.text);
  const [state, setState] = useState({ busy: false, error: '', sent: false });
  async function send(e) {
    e.preventDefault();
    setState({ busy: true, error: '', sent: false });
    try {
      const res = await fetch('/api/public/submissions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'line', line_id: line.id, text }) });
      const data = await res.json().catch(() => ({}));
      setState({ busy: false, error: res.ok ? '' : data.error || 'That didn’t go through. Try again.', sent: res.ok });
    } catch {
      setState({ busy: false, error: 'That didn’t go through. Try again.', sent: false });
    }
  }
  if (state.sent) return <p className="tr-fix" role="status">Sent, salamat! It’s checked against the video before it shows.</p>;
  return (
    <form className="tr-fix" onSubmit={send}>
      <label>What was really said
        <input value={text} maxLength={400} onChange={(e) => setText(e.target.value)} autoFocus />
      </label>
      <button className="btn primary small" disabled={state.busy || !text.trim() || text.trim() === line.text}>Send fix</button>
      <button type="button" className="btn ghost small" onClick={onClose}>Cancel</button>
      {state.error && <p role="alert">{state.error}</p>}
    </form>
  );
}

export function FullTranscript({ lines, turns, index, names, onSeek }) {
  const [q, setQ] = useState('');
  const [fixing, setFixing] = useState(null);
  const needle = q.trim().toLowerCase();
  const hits = needle ? lines.filter((l) => l.text.toLowerCase().includes(needle)).length : 0;
  const top = useRef(null);
  return (
    <section className="tr-full" ref={top}>
      <div className="tr-full-head">
        <h2 className="section-title">Transcript</h2>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a line" aria-label="Find a line in this battle" />
        {needle && <span className="tr-hits" role="status">{hits === 1 ? '1 line' : `${hits} lines`}</span>}
      </div>
      <p className="tr-note">Written by AI, so expect mistakes. Click a line to hear it, or fix it if it’s wrong.</p>
      {turns.map((t) => {
        const shown = lines.slice(t.start, t.start + t.count).map((l, i) => ({ l, i: t.start + i })).filter(({ l }) => !needle || l.text.toLowerCase().includes(needle));
        if (!shown.length) return null;
        return (
          <div key={t.start} className={`tr-turn ${sideClass(t.side)}`}>
            <h3>{t.side ? names[t.side] : 'Host'}{t.round > 0 && <span>Round {t.round}</span>}</h3>
            <ol>
              {shown.map(({ l, i }) => (
                <li key={l.id} className={l.side === null ? 'host' : undefined}>
                  <div className="tr-row">
                    <button type="button" className={`tr-line${i === index ? ' on' : ''}`} onClick={() => onSeek(l.at)}><time>{clock(l.at)}</time><span>{l.text}</span></button>
                    <button type="button" className="tr-edit" aria-label={`Fix this line: ${l.text}`} onClick={() => setFixing(fixing === l.id ? null : l.id)}>Fix</button>
                  </div>
                  {fixing === l.id && <FixForm line={l} onClose={() => setFixing(null)} />}
                </li>
              ))}
            </ol>
          </div>
        );
      })}
    </section>
  );
}
