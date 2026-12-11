import 'dotenv/config';
import { createApp } from './app.js';
import { migrate } from '../src/migrate.js';
import { renewDue } from '../src/push.js';

const port = Number(process.env.PORT) || 3001;

// Bring the database up to date first, so a deploy with new tables works without a manual step.
try {
  await migrate();
} catch (err) {
  console.error('Could not update the database schema:', err.message);
}
createApp().listen(port, () => {
  console.log(`API running on http://localhost:${port}`);
  // Keep live updates subscribed (only online, where the site has a public address).
  renewDue().then((r) => { if (r.renewed || r.stopped) console.log('Live updates:', r); }).catch((err) => console.error('Live updates:', err.message));
});
