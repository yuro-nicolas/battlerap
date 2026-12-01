// Single-admin auth: credentials live in env vars, the session in an httpOnly cookie.
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import { Router } from 'express';

const COOKIE = 'br_admin';
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

function config() {
  const { ADMIN_USERNAME, ADMIN_PASSWORD_HASH, JWT_SECRET } = process.env;
  if (!ADMIN_USERNAME || !ADMIN_PASSWORD_HASH || !JWT_SECRET) {
    throw new Error('ADMIN_USERNAME, ADMIN_PASSWORD_HASH and JWT_SECRET must be set. Run npm run set-admin-password.');
  }
  return { username: ADMIN_USERNAME, hash: ADMIN_PASSWORD_HASH, secret: JWT_SECRET };
}

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/**
 * No login needed when all three hold: no admin password is set, the server isn't in production,
 * and the request comes from this same computer. Online (production) the login is always required.
 */
export function localNoLogin(req) {
  return !process.env.ADMIN_PASSWORD_HASH
    && process.env.NODE_ENV !== 'production'
    && LOOPBACK.has(req.ip ?? req.socket?.remoteAddress);
}

export function requireAdmin(req, res, next) {
  if (localNoLogin(req)) {
    req.admin = { sub: 'this computer', local: true };
    return next();
  }
  try {
    const token = req.cookies?.[COOKIE];
    if (!token) return res.status(401).json({ error: 'Not logged in' });
    req.admin = jwt.verify(token, config().secret);
    next();
  } catch {
    res.status(401).json({ error: 'Session expired. Log in again.' });
  }
}

export function authRouter() {
  const router = Router();

  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    message: { error: 'Too many login attempts. Try again in 15 minutes.' },
  });

  router.post('/login', loginLimiter, async (req, res) => {
    const { username, password } = req.body ?? {};
    const cfg = config();
    const ok = username === cfg.username && typeof password === 'string' && (await bcrypt.compare(password, cfg.hash));
    if (!ok) return res.status(401).json({ error: 'Wrong username or password' });
    const token = jwt.sign({ sub: cfg.username }, cfg.secret, { expiresIn: '7d' });
    res.cookie(COOKIE, token, {
      httpOnly: true,
      sameSite: 'strict',
      secure: process.env.NODE_ENV === 'production',
      maxAge: WEEK_MS,
      path: '/',
    });
    res.json({ username: cfg.username });
  });

  router.post('/logout', (req, res) => {
    res.clearCookie(COOKIE, { path: '/' });
    res.json({ ok: true });
  });

  router.get('/me', requireAdmin, (req, res) => res.json({ username: req.admin.sub, local: !!req.admin.local }));

  return router;
}
