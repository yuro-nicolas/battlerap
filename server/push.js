// The address YouTube's hub calls: GET to confirm a subscription, POST with each upload.
import express, { Router } from 'express';
import { verify, handleNotification } from '../src/push.js';

export function pushRouter() {
  const r = Router();
  r.get('/push', async (req, res) => {
    const challenge = await verify(req.query);
    if (challenge) res.type('text').send(String(challenge));
    else res.status(404).type('text').send('Unknown subscription');
  });
  r.post('/push', express.text({ type: ['application/atom+xml', 'application/xml', 'text/xml'], limit: '512kb' }), async (req, res) => {
    // Answer at once so the hub doesn't retry, then do the work.
    res.status(204).end();
    const body = typeof req.body === 'string' ? req.body : '';
    try {
      const result = await handleNotification(body, req.get('x-hub-signature-256') || req.get('x-hub-signature'));
      if (result.source) console.log(`Live update from ${result.source}: ${result.newVideos} new, ${result.approved} live, ${result.retitled} retitled`);
    } catch (err) {
      console.error('Live update failed:', err.message);
    }
  });
  return r;
}
