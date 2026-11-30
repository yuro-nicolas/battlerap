import express from 'express';
import cookieParser from 'cookie-parser';
import { authRouter, requireAdmin } from './auth.js';
import { adminRouter } from './admin.js';
import { publicRouter } from './public.js';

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

  // Express 5 forwards errors thrown in async handlers here.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status && err.status < 500 ? err.status : 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: status === 500 ? 'Something went wrong on the server' : err.message });
  });

  return app;
}
