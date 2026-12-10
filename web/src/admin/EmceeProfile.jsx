import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../api.js';

const LINKS = [['facebook', 'Facebook'], ['instagram', 'Instagram'], ['youtube', 'YouTube'], ['spotify', 'Spotify'], ['tiktok', 'TikTok'], ['x', 'X']];
const OUT = 600; // saved photos are 600 × 600
const BOX = 280; // size of the crop preview

/** Square crop: drag the photo to place it, use the slider to zoom. */
export function PhotoCropper({ file, onCancel, onSave, busy }) {
  const canvas = useRef(null);
  const [img, setImg] = useState(null);
  const [zoom, setZoom] = useState(1);
  const [off, setOff] = useState({ x: 0, y: 0 });
  const drag = useRef(null);

  useEffect(() => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => { setImg(image); setZoom(1); setOff({ x: 0, y: 0 }); };
    image.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);

  // Where the photo sits in a square of `size`: cover the square, then zoom and shift.
  const layout = (size) => {
    const base = size / Math.min(img.width, img.height);
    const scale = base * zoom;
    const w = img.width * scale;
    const h = img.height * scale;
    const maxX = (w - size) / 2;
    const maxY = (h - size) / 2;
    const x = Math.max(-maxX, Math.min(maxX, off.x * (size / BOX)));
    const y = Math.max(-maxY, Math.min(maxY, off.y * (size / BOX)));
    return { dx: (size - w) / 2 + x, dy: (size - h) / 2 + y, w, h };
  };

  useEffect(() => {
    if (!img || !canvas.current) return;
    const ctx = canvas.current.getContext('2d');
    const { dx, dy, w, h } = layout(BOX * 2);
    ctx.clearRect(0, 0, BOX * 2, BOX * 2);
    ctx.drawImage(img, dx, dy, w, h);
  }, [img, zoom, off]); // eslint-disable-line react-hooks/exhaustive-deps

  async function save() {
    const out = document.createElement('canvas');
    out.width = OUT;
    out.height = OUT;
    const ctx = out.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    const { dx, dy, w, h } = layout(OUT);
    ctx.drawImage(img, dx, dy, w, h);
    const blobOf = (type, q) => new Promise((resolve) => out.toBlob(resolve, type, q));
    let blob = await blobOf('image/webp', 0.86);
    if (!blob || blob.type !== 'image/webp') blob = await blobOf('image/jpeg', 0.88); // Safari can't make WebP
    onSave(blob);
  }

  return (
    <div className="cropper">
      <canvas
        ref={canvas}
        width={BOX * 2}
        height={BOX * 2}
        style={{ width: BOX, height: BOX }}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, off }; }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (d) setOff({ x: d.off.x + e.clientX - d.x, y: d.off.y + e.clientY - d.y });
        }}
        onPointerUp={() => {
          drag.current = null;
          // Keep the stored offset inside the photo, so the next drag starts from what's shown.
          if (img) {
            const { dx, dy, w, h } = layout(BOX);
            setOff({ x: dx - (BOX - w) / 2, y: dy - (BOX - h) / 2 });
          }
        }}
        aria-label="Drag to place the photo"
      />
      <label className="zoom">Zoom
        <input type="range" min={1} max={3} step={0.01} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} />
      </label>
      <p className="hint">Drag to place the face in the square. Saved as {OUT} × {OUT}.</p>
      <div className="row-actions">
        <button type="button" className="primary" onClick={save} disabled={!img || busy}>{busy ? 'Saving…' : 'Save photo'}</button>
        <button type="button" onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </div>
  );
}

export default function EmceeProfile({ emceeId, onBack, onError, flash }) {
  const [p, setP] = useState(null);
  const [places, setPlaces] = useState([]);
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const loadedTown = useRef(null);
  const loadedSpot = useRef('');

  const load = async () => {
    const data = await api(`/admin/emcees/${emceeId}/profile`);
    loadedTown.current = data.hometown;
    loadedSpot.current = data.lat ?? '';
    setP({ ...data, links: data.links || {} });
  };
  useEffect(() => {
    load().catch(onError);
    api('/admin/places').then(setPlaces).catch(() => {});
  }, [emceeId]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k) => (e) => setP((x) => ({ ...x, [k]: e.target.value }));
  const setLink = (k) => (e) => setP((x) => ({ ...x, links: { ...x.links, [k]: e.target.value } }));

  async function saveProfile(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const body = { ...p };
      if (p.hometown !== loadedTown.current && String(p.lat ?? '') === String(loadedSpot.current)) { body.lat = ''; body.lng = ''; body.region = ''; }
      await api(`/admin/emcees/${emceeId}/profile`, { method: 'PUT', body });
      await load();
      flash(`Saved ${p.display_name}'s profile`);
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  }

  async function savePhoto(blob) {
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/emcees/${emceeId}/photo`, { method: 'PUT', headers: { 'content-type': blob.type }, body: blob, credentials: 'same-origin' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new ApiError(res.status, data.error || 'Upload failed');
      setFile(null);
      setP((x) => ({ ...x, photo_url: data.photo_url }));
      flash(`Photo saved (${Math.round(blob.size / 1024)} KB)`);
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  }

  async function removePhoto() {
    if (!window.confirm('Remove this photo?')) return;
    try {
      await api(`/admin/emcees/${emceeId}/photo`, { method: 'DELETE' });
      setP((x) => ({ ...x, photo_url: null, photo_credit: '' }));
      flash('Photo removed');
    } catch (err) {
      onError(err);
    }
  }

  if (!p) return <p className="empty">Loading…</p>;
  return (
    <section>
      <h2>
        <button className="link" onClick={onBack}>Emcees</button> / {p.display_name}
        <a className="hint" href={`/emcees/${p.slug}`} target="_blank" rel="noreferrer">View the public page</a>
      </h2>
      <div className="profile-editor">
        <fieldset className="photo-box">
          <legend>Photo</legend>
          {file ? (
            <PhotoCropper file={file} busy={busy} onCancel={() => setFile(null)} onSave={savePhoto} />
          ) : (
            <>
              {p.photo_url ? <img className="photo-current" src={p.photo_url} alt="" /> : <div className="photo-current empty">No photo</div>}
              <div className="row-actions">
                <label className="button">
                  {p.photo_url ? 'Change photo' : 'Choose photo'}
                  <input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => { if (e.target.files[0]) setFile(e.target.files[0]); e.target.value = ''; }} />
                </label>
                {p.photo_url && <button type="button" className="danger" onClick={removePhoto}>Remove</button>}
              </div>
              <p className="hint">Use photos you're allowed to share, such as a league's promo photo or one the emcee sent. Put who took it in the credit.</p>
            </>
          )}
        </fieldset>

        <form className="league-form" onSubmit={saveProfile}>
          <fieldset>
            <legend>About</legend>
            <label>Photo credit <span className="hint">optional, shown under the photo</span>
              <input value={p.photo_credit ?? ''} onChange={set('photo_credit')} placeholder="FlipTop" maxLength={160} />
            </label>
            <label>Bio <span className="hint">{(p.bio ?? '').length} / 1500. Leave a blank line between paragraphs.</span>
              <textarea rows={6} value={p.bio ?? ''} onChange={set('bio')} maxLength={1500} />
            </label>
            <div className="ev-row2">
              <label>Hometown <span className="hint">Pick a suggestion, or type any town</span>
                <input value={p.hometown ?? ''} onChange={set('hometown')} list="ph-places-emcee" placeholder="Mabalacat, Pampanga" />
              </label>
              <label>Battling since <span className="hint">optional</span>
                <input inputMode="numeric" value={p.active_since ?? ''} onChange={set('active_since')} placeholder="2014" />
              </label>
            </div>
            <datalist id="ph-places-emcee">{places.map((x) => <option key={`${x.name}-${x.province}`} value={`${x.name}, ${x.province}`} />)}</datalist>
            <details className="coords">
              <summary>Province and map spot {p.lat != null && p.lat !== '' ? `(${Number(p.lat).toFixed(3)}, ${Number(p.lng).toFixed(3)})` : ''}</summary>
              <div className="ev-row3">
                <label>Latitude <input inputMode="decimal" value={p.lat ?? ''} onChange={set('lat')} /></label>
                <label>Longitude <input inputMode="decimal" value={p.lng ?? ''} onChange={set('lng')} /></label>
                <label>Province <input value={p.region ?? ''} onChange={set('region')} /></label>
              </div>
            </details>
          </fieldset>
          <fieldset>
            <legend>Links <span className="hint">Their official pages, as full https:// links</span></legend>
            <div className="ev-row3">
              {LINKS.map(([k, label]) => (
                <label key={k}>{label}<input value={p.links[k] ?? ''} onChange={setLink(k)} placeholder="https://" /></label>
              ))}
            </div>
          </fieldset>
          <div className="save-bar"><button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save profile'}</button></div>
        </form>
      </div>
    </section>
  );
}
