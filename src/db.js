import 'dotenv/config';
import pg from 'pg';

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is not set. Copy .env.example to .env and fill it in.');
}

const isLocal = /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL);

// SSL is configured below, so drop sslmode/channel_binding from the URL.
// This also silences pg's "SSL modes are treated as aliases" warning for Neon URLs.
const url = new URL(process.env.DATABASE_URL);
url.searchParams.delete('sslmode');
url.searchParams.delete('channel_binding');

export const pool = new pg.Pool({
  connectionString: url.toString(),
  // Neon requires SSL; a local Postgres usually doesn't have it.
  ssl: isLocal ? false : { rejectUnauthorized: true },
});

// The database closes idle connections when it sleeps. The pool opens new ones by itself, but
// without this handler that ordinary event would crash the whole server.
pool.on('error', (err) => console.error('Idle database connection closed:', err.message));

export const query = (text, params) => pool.query(text, params);
