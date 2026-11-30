// Prompts for an admin password and adds ADMIN_USERNAME, ADMIN_PASSWORD_HASH and JWT_SECRET to .env.
import { readFile, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';
import bcrypt from 'bcryptjs';

// In a terminal: normal prompt for the username, hidden typing for the password.
// When input is piped (e.g. in CI), both lines are read from stdin.
function readHidden(prompt) {
  process.stdout.write(prompt);
  return new Promise((resolve) => {
    let value = '';
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding('utf8');
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          process.stdin.setRawMode(false);
          process.stdin.pause();
          process.stdin.off('data', onData);
          process.stdout.write('\n');
          return resolve(value);
        }
        if (ch === '\u0003') process.exit(130); // Ctrl+C
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1); // Backspace
        else value += ch;
      }
    };
    process.stdin.on('data', onData);
  });
}

let username;
let password;
if (process.stdin.isTTY) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  username = await new Promise((resolve) => rl.question('Admin username [admin]: ', resolve));
  rl.close();
  password = await readHidden('Admin password (12+ characters, hidden as you type): ');
} else {
  const rl = createInterface({ input: process.stdin, terminal: false });
  const lines = rl[Symbol.asyncIterator]();
  username = (await lines.next()).value ?? '';
  password = (await lines.next()).value ?? '';
  rl.close();
}
username = username.trim() || 'admin';

if (password.length < 12) {
  console.error('Use at least 12 characters.');
  process.exit(1);
}

const hash = await bcrypt.hash(password, 12);
const envPath = new URL('../.env', import.meta.url);
let env = '';
try {
  env = await readFile(envPath, 'utf8');
} catch {
  // no .env yet
}

const set = (text, key, value) => {
  // Quote the hash: it contains "$", which dotenv would otherwise try to expand.
  const line = `${key}='${value}'`;
  const re = new RegExp(`^${key}=.*$`, 'm');
  return re.test(text) ? text.replace(re, line) : `${text.replace(/\n?$/, '\n')}${line}\n`;
};

env = set(env, 'ADMIN_USERNAME', username);
env = set(env, 'ADMIN_PASSWORD_HASH', hash);
if (!/^JWT_SECRET=/m.test(env)) env = set(env, 'JWT_SECRET', randomBytes(32).toString('hex'));

await writeFile(envPath, env);
console.log(`Saved login for "${username}" to .env. Restart the API if it's running.`);
