import 'dotenv/config';
import { createApp } from './app.js';
import { migrate } from '../src/migrate.js';

const port = Number(process.env.PORT) || 3001;

// Bring the database up to date first, so a deploy with new tables works without a manual step.
try {
  await migrate();
} catch (err) {
  console.error('Could not update the database schema:', err.message);
}
createApp().listen(port, () => console.log(`API running on http://localhost:${port}`));
