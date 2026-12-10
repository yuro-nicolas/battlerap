import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import '@fontsource-variable/archivo/wdth.css';
import './site.css';
import { PlayerProvider, VinylPlayer } from './player.jsx';

export function SearchBox({ big = false, autoFocus = false, initial = '' }) {
  const [q, setQ] = useState(initial);
  const navigate = useNavigate();
  useEffect(() => { setQ(initial); }, [initial]);
  return (
    <form
      role="search"
      className={big ? 'search big' : 'search'}
      onSubmit={(e) => {
        e.preventDefault();
        if (q.trim()) navigate(`/search?q=${encodeURIComponent(q.trim())}`);
      }}
    >
      <svg className="search-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></svg>
      <input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search emcees and battles"
        aria-label="Search emcees and battles"
        autoFocus={autoFocus}
      />
      {big && <button type="submit">Search</button>}
    </form>
  );
}

const Icon = {
  home: <path d="M3 11 12 4l9 7v9h-6v-6H9v6H3z" />,
  battles: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m10 9 5 3-5 3z" /></>,
  emcees: <><circle cx="12" cy="8" r="4" /><path d="M4 21c1-4 4-6 8-6s7 2 8 6" /></>,
  leagues: <><path d="M5 4h14v4a7 7 0 0 1-14 0z" /><path d="M9 20h6M12 15v5" /></>,
  music: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="2.5" /></>,
  events: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></>,
  search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></>,
};

export default function Layout() {
  const { pathname } = useLocation();
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <PlayerProvider>
    <div className="site">
      <a className="skip" href="#main">Skip to content</a>
      <header className={scrolled ? 'masthead solid' : 'masthead'}>
        <Link to="/" className="wordmark" aria-label="Battlerap home">
          Battlerap
        </Link>
        <nav className="nav" aria-label="Main">
          <NavLink to="/" end>Home</NavLink>
          <NavLink to="/battles">Battles</NavLink>
          <NavLink to="/emcees">Emcees</NavLink>
          <NavLink to="/leagues">Leagues</NavLink>
          <NavLink to="/music" className={({ isActive }) => (isActive || /^\/(crews|releases)\//.test(pathname) ? 'active' : '')}>Music</NavLink>
          <NavLink to="/events" className={({ isActive }) => (isActive || pathname === '/map' ? 'active' : '')}>Events</NavLink>
        </nav>
        <SearchBox />
      </header>

      <main id="main" className="page">
        <Outlet />
      </main>

      <footer className="footer">
        <p>Battlerap keeps a record of Philippine battle rap. Videos play from each league's own YouTube channel. Not affiliated with any league.</p>
        <p><Link to="/submit">Send a missing battle</Link> or <Link to="/submit?type=other">tell us what to fix</Link>. <Link to="/about">About Battlerap</Link>.</p>
      </footer>

      <nav className="tabbar" aria-label="Main">
        {[['/', 'Home', 'home'], ['/battles', 'Battles', 'battles'], ['/emcees', 'Emcees', 'emcees'], ['/leagues', 'Leagues', 'leagues'], ['/events', 'Events', 'events'], ['/music', 'Music', 'music'], ['/search', 'Search', 'search']].map(([to, label, icon]) => (
          <NavLink key={to} to={to} end={to === '/'}>
            <svg viewBox="0 0 24 24" aria-hidden="true">{Icon[icon]}</svg>
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>
      <VinylPlayer />
    </div>
    </PlayerProvider>
  );
}
