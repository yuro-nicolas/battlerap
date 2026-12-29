import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import Queue from './Queue.jsx';
import Emcees from './Emcees.jsx';
import Activity from './Activity.jsx';
import Leagues from './Leagues.jsx';
import Tournaments from './Tournaments.jsx';
import Results from './Results.jsx';
import Inbox from './Inbox.jsx';
import Events from './Events.jsx';
import Transcripts from './Transcripts.jsx';
import Music from './Music.jsx';
import './admin.css';

const PAGES = { queue: 'Review queue', inbox: 'Inbox', results: 'Results', emcees: 'Emcees', leagues: 'Leagues', events: 'Events', music: 'Music', transcripts: 'Transcripts', tournaments: 'Tournaments', activity: 'Activity' };

function Login({ onLogin }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const me = await api('/auth/login', { method: 'POST', body: { username, password } });
      onLogin(me.username);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="admin login">
      <form onSubmit={submit} className="card">
        <h1>Battlerap Admin</h1>
        <label>
          Username
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoFocus />
        </label>
        <label>
          Password
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
        </label>
        {error && <p className="error">{error}</p>}
        <button className="primary" disabled={busy || !username || !password}>{busy ? 'Logging in…' : 'Log in'}</button>
      </form>
    </main>
  );
}

export default function AdminApp() {
  const [user, setUser] = useState(undefined); // undefined = checking, null = logged out
  const [local, setLocal] = useState(false);
  const [page, setPage] = useState('queue');
  const [inboxCount, setInboxCount] = useState(0);

  // Stable, so the pages' data loaders don't re-run on every render.
  const onAuthError = useCallback((err) => {
    if (err?.status === 401) setUser(null);
  }, []);

  useEffect(() => {
    document.title = 'Battlerap Admin';
    let robots = document.querySelector('meta[name=robots]');
    if (!robots) {
      robots = Object.assign(document.createElement('meta'), { name: 'robots' });
      document.head.append(robots);
    }
    robots.content = 'noindex';
  }, []);

  useEffect(() => {
    if (user) api('/admin/submissions/counts').then((c) => setInboxCount(c.pending || 0)).catch(() => {});
  }, [user]);

  useEffect(() => {
    api('/auth/me').then((me) => { setUser(me.username); setLocal(!!me.local); }).catch(() => setUser(null));
  }, []);

  if (user === undefined) return null;
  if (!user) return <Login onLogin={setUser} />;

  async function logout() {
    await api('/auth/logout', { method: 'POST' });
    setUser(null);
  }

  return (
    <div className="admin shell">
      <header className="top">
        <strong className="brand">Battlerap</strong>
        <nav>
          {Object.entries(PAGES).map(([key, label]) => (
            <button key={key} className={page === key ? 'tab active' : 'tab'} onClick={() => setPage(key)}>
              {label}{key === 'inbox' && inboxCount > 0 && <span className="count">{inboxCount}</span>}
            </button>
          ))}
        </nav>
        {local
          ? <span className="who" title="No admin password is set, so the admin opens without a login on this computer. Online, a login is always required.">No login on this computer</span>
          : <span className="who">{user} · <button className="link" onClick={logout}>Log out</button></span>}
      </header>
      <main className="content">
        {page === 'queue' && <Queue onAuthError={onAuthError} />}
        {page === 'inbox' && <Inbox onAuthError={onAuthError} onCount={setInboxCount} />}
        {page === 'results' && <Results onAuthError={onAuthError} />}
        {page === 'emcees' && <Emcees onAuthError={onAuthError} />}
        {page === 'leagues' && <Leagues onAuthError={onAuthError} />}
        {page === 'events' && <Events onAuthError={onAuthError} />}
        {page === 'music' && <Music onAuthError={onAuthError} />}
        {page === 'transcripts' && <Transcripts onAuthError={onAuthError} />}
        {page === 'tournaments' && <Tournaments onAuthError={onAuthError} />}
        {page === 'activity' && <Activity onAuthError={onAuthError} />}
      </main>
    </div>
  );
}
