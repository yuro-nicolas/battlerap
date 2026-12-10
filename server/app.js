import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cookieParser from 'cookie-parser';
import { authRouter, requireAdmin } from './auth.js';
import { adminRouter } from './admin.js';
import { publicRouter } from './public.js';
import { metaFor, renderHtml } from './meta.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // behind Render / Vercel, so rate limits see the real IP
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  app.get('/api/health', (req, res) => res.json({ ok: true }));
  app.use('/api/public', publicRouter());
  app.use('/api/auth', authRouter());
  app.use('/api/admin', requireAdmin, adminRouter());

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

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
      const origin = process.env.PUBLIC_URL?.replace(/\/$/, '') || `${req.protocol}://${req.get('host')}`;
      const meta = await metaFor(req.path, origin);
      res.set('Cache-Control', 'no-cache').type('html').send(renderHtml(template, meta, `${origin}${req.path}`));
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
