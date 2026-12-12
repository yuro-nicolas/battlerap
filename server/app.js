import { checkFeedsSoon } from '../src/feeds.js';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import { authRouter, requireAdmin } from './auth.js';
import { adminRouter } from './admin.js';
import { publicRouter } from './public.js';
import { metaFor, renderHtml } from './meta.js';
import { robotsTxt, sitemapXml } from './sitemap.js';
import { serveImage } from './music.js';
import { pushRouter } from './push.js';
import { query } from '../src/db.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // behind Render / Vercel, so rate limits see the real IP
  app.use(compression()); // gzip pages, scripts and API answers
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'X-Frame-Options': 'SAMEORIGIN',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    });
    if (process.env.NODE_ENV === 'production') res.set('Strict-Transport-Security', 'max-age=31536000');
    next();
  });
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  app.get('/api/health', (req, res) => res.json({ ok: true }));
  // Someone is using the site: check the channels' upload feeds in the background (every 10 minutes at most).
  app.use((req, res, next) => { if (req.method === 'GET' || req.path.startsWith('/api/youtube')) checkFeedsSoon(); next(); });
  app.use('/api/public', publicRouter());
  app.use('/api/auth', authRouter());
  app.use('/api/admin', requireAdmin, adminRouter());

  app.use('/api/youtube', pushRouter()); // live updates from YouTube; no login, checked by signature instead
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

  const originOf = (req) => process.env.PUBLIC_URL?.replace(/\/$/, '') || `${req.protocol}://${req.get('host')}`;
  app.get('/robots.txt', (req, res) => res.type('text').set('Cache-Control', 'public, max-age=86400').send(robotsTxt(originOf(req))));
  app.get('/sitemap.xml', async (req, res) => {
    res.type('application/xml').set('Cache-Control', 'public, max-age=3600').send(await sitemapXml(originOf(req)));
  });

  // Emcee photos, stored in the database. The ?v= in their address changes with each new photo,
  // so browsers can keep them for a year.
  app.get('/media/crews/:slug', (req, res) => serveImage('crew', req.params.slug, res, Boolean(req.query.v)));
  app.get('/media/releases/:slug', (req, res) => serveImage('release', req.params.slug, res, Boolean(req.query.v)));
  app.get('/media/emcees/:slug', async (req, res) => {
    const { rows } = await query(
      'SELECT p.mime, p.image FROM emcee_photos p JOIN emcees e ON e.id = p.emcee_id WHERE e.slug = $1', [req.params.slug]);
    if (!rows.length) return res.status(404).type('text').send('No photo');
    res.set('Cache-Control', req.query.v ? 'public, max-age=31536000, immutable' : 'public, max-age=3600');
    res.type(rows[0].mime).send(rows[0].image);
  });

  // When the site has been built (npm run build), serve it from here too, so one service
  // runs both and the admin login cookie stays on one address.
  const dist = fileURLToPath(new URL('../web/dist', import.meta.url));
  if (existsSync(dist)) {
    app.use(express.static(dist, { index: false, maxAge: '1h', setHeaders: (res, path) => {
      if (/[\\/]assets[\\/]/.test(path)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    } }));
    // Any other address is a page of the site: send the app, with that page's link-preview tags filled in.
    const template = readFileSync(`${dist}/index.html`, 'utf8');
    app.get(/^(?!\/api\/).*/, async (req, res) => {
      const origin = originOf(req);
      const meta = await metaFor(req.path, origin);
      if (meta.private) res.set('X-Robots-Tag', 'noindex');
      res.status(meta.notFound ? 404 : 200).set('Cache-Control', 'no-cache').type('html').send(renderHtml(template, meta, `${origin}${req.path}`));
    });
  }

  // Express 5 forwards errors thrown in async handlers here.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status && err.status < 500 ? err.status : 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: status === 500 ? 'Something went wrong on the server' : err.message, ...(status < 500 && err.extra) });
  });

  return app;
}
