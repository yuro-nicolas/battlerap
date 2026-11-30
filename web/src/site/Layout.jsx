import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import '@fontsource-variable/archivo/wdth.css';
import './site.css';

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
      <input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={big ? 'Search an emcee or a battle' : 'Search'}
        aria-label="Search emcees and battles"
        autoFocus={autoFocus}
      />
      <button type="submit">Search</button>
    </form>
  );
}

export default function Layout() {
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  return (
    <div className="site">
      <a className="skip" href="#main">Skip to content</a>
      <header className="masthead">
        <Link to="/" className="wordmark">Battlerap</Link>
        <nav className="nav" aria-label="Main">
          <NavLink to="/battles">Battles</NavLink>
          <NavLink to="/emcees">Emcees</NavLink>
          <NavLink to="/leagues">Leagues</NavLink>
        </nav>
        {pathname !== '/' && <SearchBox />}
      </header>
      <main id="main" className="page">
        <Outlet />
      </main>
      <footer className="footer">
        <p>Battlerap keeps a record of Philippine battle rap. Videos play from each league's own YouTube channel. Not affiliated with any league.</p>
      </footer>
    </div>
  );
}
