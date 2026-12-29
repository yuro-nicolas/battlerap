import { useEffect, useMemo, useRef, useState } from 'react';

const clock = (s) => (s >= 3600 ? `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}` : `${Math.floor(s / 60)}`) + `:${String(s % 60).padStart(2, '0')}`;

// Parts that aren't a round: before the first one, and after the last one.
const PARTS = { 0: 'Intro', 98: 'Outro', 99: 'Judging' };
export const roundName = (round) => PARTS[round] ?? `Round ${round}`;

const DEFAULTS = { view: 'live', live: 'popup', rounds: false };
const CHOICES = {
  view: [['live', 'Live'], ['full', 'Full transcript'], ['off', 'Off']],
  live: [['popup', 'Pop up'], ['highlight', 'Highlight']],
};

/** The viewer's transcript settings, remembered in this browser. */
export function useTranscriptOptions() {
  const [options, setOptions] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('transcript')) ?? {};
      const ok = (k) => (CHOICES[k].some(([v]) => v === saved[k]) ? saved[k] : DEFAULTS[k]);
      return { view: ok('view'), live: ok('live'), rounds: saved.rounds === true };
    } catch { return DEFAULTS; }
  });
  const set = (change) => {
    const next = { ...options, ...change };
    setOptions(next);
    try { localStorage.setItem('transcript', JSON.stringify(next)); } catch { /* private window */ }
  };
  return [options, set];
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

/** Splits lines wherever the speaker changes. The intro and judging are one block each. */
export function useTurns(lines) {
  return useMemo(() => {
    const turns = [];
    lines.forEach((l, i) => {
      const last = turns.at(-1);
      const part = l.round in PARTS;
      // A short host interruption doesn't split an emcee's turn.
      if (last && l.round === last.round && (part || l.side === null || l.side === last.side)) { last.count += 1; return; }
      turns.push({ side: part ? null : l.side, round: l.round, part, start: i, count: 1 });
    });
    return turns;
  }, [lines]);
}

function Choice({ label, name, options, set }) {
  return (
    <div className="tr-choice" role="group" aria-label={label}>
      {CHOICES[name].map(([key, text]) => (
        <button key={key} type="button" aria-pressed={options[name] === key} onClick={() => set({ [name]: key })}>{text}</button>
      ))}
    </div>
  );
}

export function TranscriptOptions({ options, set }) {
  return (
    <div className="tr-options">
      <Choice label="Transcript" name="view" options={options} set={set} />
      {options.view === 'live' && <Choice label="Live lines" name="live" options={options} set={set} />}
      {options.view !== 'off' && (
        <label><input type="checkbox" checked={options.rounds} onChange={(e) => set({ rounds: e.target.checked })} /> Show rounds</label>
      )}
    </div>
  );
}

/** Jump to a round, the intro or the judging. */
export function RoundBar({ lines, index, onSeek }) {
  const parts = useMemo(() => lines.reduce((all, l, i) => {
    if (all.at(-1)?.round !== l.round) all.push({ round: l.round, start: i, at: l.at });
    return all;
  }, []), [lines]);
  const now = lines[index]?.round;
  return (
    <div className="tr-rounds">
      {parts.map((p) => <button key={p.start} type="button" aria-current={p.round === now || undefined} onClick={() => onSeek(p.at)}>{roundName(p.round)}</button>)}
    </div>
  );
}

const whoSaid = (line, names) => (line.side ? names[line.side] : line.round in PARTS ? PARTS[line.round] : 'Host');

/** One line at a time under the video, like a subtitle. Never on top of the player. */
export function PopupLine({ lines, index, names, rounds }) {
  const line = lines[index];
  return (
    <div className="tr-popup">
      {line && (
        <p key={line.id}>
          <span>{whoSaid(line, names)}{rounds && line.side && `, ${roundName(line.round)}`}</span>
          {line.text}
        </p>
      )}
    </div>
  );
}

/** The text beside the video, with the current line highlighted and kept in view. */
export function HighlightLines({ lines, turns, index, names, rounds, onSeek }) {
  const box = useRef(null);
  const touched = useRef(0);
  useEffect(() => {
    const el = box.current?.querySelector('.on');
    // Leave the scrolling alone for a few seconds after the reader moves it.
    if (!el || Date.now() - touched.current < 5000) return;
    box.current.scrollTop = el.offsetTop - box.current.clientHeight / 2 + el.offsetHeight / 2;
  }, [index]);
  const touch = () => { touched.current = Date.now(); };
  return (
    <aside className="tr-side" ref={box} onWheel={touch} onTouchMove={touch} aria-label="Live transcript">
      {turns.map((t) => (
        <div key={t.start}>
          <TurnTitle turn={t} names={names} rounds={rounds} />
          {lines.slice(t.start, t.start + t.count).map((l, i) => (
            <button key={l.id} type="button" className={t.start + i === index ? 'on' : undefined} onClick={() => { touched.current = 0; onSeek(l.at); }}>{l.text}</button>
          ))}
        </div>
      ))}
    </aside>
  );
}

function TurnTitle({ turn, names, rounds }) {
  if (turn.part) return <h3>{roundName(turn.round)}</h3>;
  return <h3>{turn.side ? names[turn.side] : 'Host'}{rounds && `, ${roundName(turn.round)}`}</h3>;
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

export function FullTranscript({ lines, turns, index, names, rounds, onSeek }) {
  const [q, setQ] = useState('');
  const [fixing, setFixing] = useState(null);
  const needle = q.trim().toLowerCase();
  const matches = (l) => !needle || l.text.toLowerCase().includes(needle);
  const hits = needle ? lines.filter(matches).length : 0;
  return (
    <section className="tr-full">
      <h2 className="section-title">Transcript</h2>
      <p className="tr-note">Written by AI, so expect mistakes. Click a line to hear it.</p>
      <p>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a line" aria-label="Find a line in this battle" />
        {needle && <span className="tr-note" role="status"> {hits === 1 ? '1 line' : `${hits} lines`}</span>}
      </p>
      {turns.map((t) => {
        const shown = lines.slice(t.start, t.start + t.count).map((l, i) => ({ l, i: t.start + i })).filter(({ l }) => matches(l));
        if (!shown.length) return null;
        return (
          <div key={t.start}>
            <TurnTitle turn={t} names={names} rounds={rounds} />
            {shown.map(({ l, i }) => (
              <div key={l.id}>
                <div className="tr-row">
                  <button type="button" className={`tr-line${i === index ? ' on' : ''}`} onClick={() => onSeek(l.at)}><time>{clock(l.at)}</time><span>{l.text}</span></button>
                  <button type="button" className="tr-edit" aria-label={`Fix this line: ${l.text}`} onClick={() => setFixing(fixing === l.id ? null : l.id)}>Fix</button>
                </div>
                {fixing === l.id && <FixForm line={l} onClose={() => setFixing(null)} />}
              </div>
            ))}
          </div>
        );
      })}
    </section>
  );
}
