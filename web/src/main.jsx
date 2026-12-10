import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import AdminApp from './admin/AdminApp.jsx';
import Layout from './site/Layout.jsx';
import Home from './site/Home.jsx';
import Battles from './site/Battles.jsx';
import Battle from './site/Battle.jsx';
import Emcees from './site/Emcees.jsx';
import Emcee from './site/Emcee.jsx';
import Leagues from './site/Leagues.jsx';
import League from './site/League.jsx';
import Search from './site/Search.jsx';
import Submit from './site/Submit.jsx';
import Compare from './site/Compare.jsx';
import Events from './site/Events.jsx';
import About from './site/About.jsx';
import Music from './site/Music.jsx';
import Crew from './site/Crew.jsx';
import Release from './site/Release.jsx';
import Event from './site/Event.jsx';

const MapPage = lazy(() => import('./site/MapPage.jsx'));
import Tournament from './site/Tournament.jsx';
import NotFound from './site/NotFound.jsx';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/admin/*" element={<AdminApp />} />
        <Route element={<Layout />}>
          <Route index element={<Home />} />
          <Route path="battles" element={<Battles />} />
          <Route path="battles/:id" element={<Battle />} />
          <Route path="emcees" element={<Emcees />} />
          <Route path="emcees/:slug" element={<Emcee />} />
          <Route path="leagues" element={<Leagues />} />
          <Route path="leagues/:slug" element={<League />} />
          <Route path="tournaments/:slug" element={<Tournament />} />
          <Route path="search" element={<Search />} />
          <Route path="submit" element={<Submit />} />
          <Route path="compare" element={<Compare />} />
          <Route path="events" element={<Events />} />
          <Route path="about" element={<About />} />
          <Route path="music" element={<Music />} />
          <Route path="crews/:slug" element={<Crew />} />
          <Route path="releases/:slug" element={<Release />} />
          <Route path="events/:slug" element={<Event />} />
          <Route path="map" element={<Suspense fallback={<p className="status narrow-top">Loading the map…</p>}><MapPage /></Suspense>} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </BrowserRouter>
  </StrictMode>,
);
