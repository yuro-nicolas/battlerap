import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Chips, Status, n, useApi, useTitle } from './shared.jsx';
import { EventsTabs } from './Events.jsx';

const PH_BOUNDS = [[4.5, 116.5], [21.2, 127.0]];
const short = (d) => new Date(d).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'Asia/Manila' });

function PlacePanel({ place, onClose }) {
  return (
    <div className="map-panel-body">
      <button type="button" className="map-close" onClick={onClose}>All places</button>
      <h2 className="map-place">{place.name}</h2>
      {place.upcoming.length > 0 && (
        <section>
          <h3>Coming up</h3>
          <ul>{place.upcoming.map((e) => (
            <li key={e.slug}><Link to={`/events/${e.slug}`}><strong>{e.name}</strong><span>{short(e.date)}{e.venue && `, ${e.venue}`}</span></Link></li>
          ))}</ul>
        </section>
      )}
      {place.leagues.length > 0 && (
        <section>
          <h3>Leagues based here</h3>
          <ul>{place.leagues.map((l) => (
            <li key={l.slug}><Link to={`/leagues/${l.slug}`}><strong>{l.name}</strong><span>{n(l.battles)} battles</span></Link></li>
          ))}</ul>
        </section>
      )}
      {place.past.length > 0 && (
        <section>
          <h3>Past events</h3>
          <ul>{place.past.slice(0, 12).map((e) => (
            <li key={e.slug}><Link to={`/events/${e.slug}`}><strong>{e.name}</strong><span>{short(e.date)}</span></Link></li>
          ))}</ul>
          {place.past.length > 12 && <p className="status">And {place.past.length - 12} more.</p>}
        </section>
      )}
    </div>
  );
}

export default function MapPage() {
  useTitle('Battle rap map');
  const state = useApi('/map');
  const [params, setParams] = useSearchParams();
  // What to show, several at once: ?show=leagues,upcoming
  const show = (params.get('show') || '').split(',').filter(Boolean);
  const showKey = show.join(',');
  const setShow = (list) => {
    const next = new URLSearchParams(params);
    if (list.length) next.set('show', list.join(',')); else next.delete('show');
    setParams(next, { replace: true, preventScrollReset: true });
  };
  const places = useMemo(() => {
    if (!state.data) return state.data;
    const kinds = showKey ? showKey.split(',') : ['leagues', 'upcoming', 'past'];
    return state.data
      .map((p) => ({ ...p, leagues: kinds.includes('leagues') ? p.leagues : [], upcoming: kinds.includes('upcoming') ? p.upcoming : [], past: kinds.includes('past') ? p.past : [] }))
      .filter((p) => p.leagues.length + p.upcoming.length + p.past.length > 0);
  }, [state.data, showKey]);
  const [picked, setPicked] = useState(null);
  const el = useRef(null);
  const map = useRef(null);
  const layer = useRef(null);

  // Create the map once.
  useEffect(() => {
    if (!el.current || map.current) return undefined;
    map.current = L.map(el.current, { zoomSnap: 0.5, minZoom: 5, maxBounds: [[2, 112], [23, 130]], attributionControl: true })
      .fitBounds(PH_BOUNDS);
    L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
      subdomains: 'abcd',
      maxZoom: 18,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
    }).addTo(map.current);
    layer.current = L.layerGroup().addTo(map.current);
    return () => { map.current?.remove(); map.current = null; };
  }, [places != null]); // the container mounts once data has loaded

  // Draw the places.
  useEffect(() => {
    if (!map.current || !places) return;
    layer.current.clearLayers();
    for (const p of places) {
      const size = p.upcoming.length + p.leagues.length + p.past.length;
      const hot = p.upcoming.length > 0;
      const isPicked = picked && picked.lat === p.lat && picked.lng === p.lng;
      L.circleMarker([p.lat, p.lng], {
        radius: Math.min(22, 7 + Math.sqrt(size) * 3),
        color: isPicked ? '#ffffff' : hot ? '#ffe600' : '#ff2e93',
        weight: isPicked ? 3 : 2,
        fillColor: hot ? '#ffe600' : '#ff2e93',
        fillOpacity: hot ? 0.85 : 0.55,
      })
        .bindTooltip(p.name, { direction: 'top', offset: [0, -8] })
        .on('click', () => setPicked(p))
        .addTo(layer.current);
    }
  }, [places, picked]);

  // ?at=lat,lng (from an event page) picks the nearest place.
  useEffect(() => {
    const at = params.get('at')?.split(',').map(Number);
    if (!places || !at || at.length !== 2 || at.some(Number.isNaN)) return;
    const near = places.reduce((best, p) => {
      const dist = (p.lat - at[0]) ** 2 + (p.lng - at[1]) ** 2;
      return !best || dist < best.dist ? { p, dist } : best;
    }, null);
    if (near) setPicked(near.p);
  }, [places, params]);

  useEffect(() => {
    if (picked && map.current) map.current.flyTo([picked.lat, picked.lng], Math.max(map.current.getZoom(), 10), { duration: 0.6 });
  }, [picked]);

  const close = () => {
    setPicked(null);
    if (params.get('at')) { const next = new URLSearchParams(params); next.delete('at'); setParams(next, { replace: true }); }
    map.current?.flyToBounds(PH_BOUNDS, { duration: 0.6 });
  };

  return (
    <div className="stack narrow-top">
      <header className="page-head with-tabs">
        <h1 className="page-title">Map</h1>
        <EventsTabs current="map" />
      </header>
      {state.data?.length > 0 && (
        <Chips label="Show" multiple value={show} onChange={(v) => { setShow(v); setPicked(null); }}
          options={[{ value: '', label: 'Everything' }, { value: 'leagues', label: 'Leagues' }, { value: 'upcoming', label: 'Upcoming events' }, { value: 'past', label: 'Past events' }]} />
      )}
      {!places ? <Status state={state} /> : (
        <div className="map-wrap">
          <div className="map" ref={el} role="region" aria-label="Map of leagues and events" />
          <aside className="map-panel">
            {picked ? <PlacePanel place={picked} onClose={close} /> : (
              <div className="map-panel-body">
                <p className="map-legend">
                  <span><i className="dot hot" /> Upcoming event</span>
                  <span><i className="dot" /> League or past events</span>
                </p>
                {places.length === 0 && show.length > 0 ? (
                  <p className="status">Nothing to show for this choice yet.</p>
                ) : places.length === 0 ? (
                  <p className="status">Nothing on the map yet. Leagues show up once their home city is set, events once they have a city.</p>
                ) : (
                  <ul className="map-places">
                    {places.map((p) => (
                      <li key={`${p.lat},${p.lng}`}>
                        <button type="button" onClick={() => setPicked(p)}>
                          <strong>{p.name}</strong>
                          <span>{[
                            p.upcoming.length && `${p.upcoming.length} coming up`,
                            p.leagues.length && p.leagues.map((l) => l.name).join(', '),
                            p.past.length && `${p.past.length} past ${p.past.length === 1 ? 'event' : 'events'}`,
                          ].filter(Boolean).join('. ')}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
