// Accounts on a hub: users, their sign-in identities, browser sessions and CLI tokens. Session ids and tokens
// are stored only as sha256 hashes, so a leaked database cannot be used to sign in.
import crypto from 'node:crypto';

export const ACCOUNTS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT, handle TEXT UNIQUE, email TEXT, avatar TEXT, created INTEGER);
  CREATE TABLE IF NOT EXISTS identities (
    provider TEXT, pid TEXT, user TEXT, email TEXT, verified INTEGER DEFAULT 0, PRIMARY KEY (provider, pid));
  CREATE INDEX IF NOT EXISTS identities_user ON identities (user);
  CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, user TEXT, created INTEGER, seen INTEGER, expires INTEGER);
  CREATE TABLE IF NOT EXISTS tokens (hash TEXT PRIMARY KEY, id TEXT, user TEXT, label TEXT, created INTEGER, used INTEGER);
  CREATE INDEX IF NOT EXISTS tokens_user ON tokens (user);
  CREATE TABLE IF NOT EXISTS devices (
    code TEXT PRIMARY KEY, user_code TEXT UNIQUE, label TEXT, user TEXT, token TEXT, created INTEGER, expires INTEGER);
  CREATE TABLE IF NOT EXISTS oauth_states (state TEXT PRIMARY KEY, provider TEXT, verifier TEXT, next TEXT, created INTEGER);
`;

const SESSION_MS = 30 * 24 * 3600 * 1000;

export const hash = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const rand = (n = 32) => crypto.randomBytes(n).toString('base64url');

// a provider's client id turns accounts on; an id without its secret is a misconfiguration and must not
// quietly leave the hub in invite mode, so it throws (naming the variable, never a value)
export function providersFromEnv(env = process.env) {
  const out = {};
  if (env.GITHUB_CLIENT_ID) {
    if (!env.GITHUB_CLIENT_SECRET) throw new Error('GITHUB_CLIENT_ID is set but GITHUB_CLIENT_SECRET is missing');
    out.github = {
      id: env.GITHUB_CLIENT_ID, secret: env.GITHUB_CLIENT_SECRET,
      authorize: env.GITHUB_AUTHORIZE_URL || 'https://github.com/login/oauth/authorize',
      token: env.GITHUB_TOKEN_URL || 'https://github.com/login/oauth/access_token',
      api: env.GITHUB_API_URL || 'https://api.github.com',
    };
  }
  if (env.GOOGLE_CLIENT_ID) {
    if (!env.GOOGLE_CLIENT_SECRET) throw new Error('GOOGLE_CLIENT_ID is set but GOOGLE_CLIENT_SECRET is missing');
    out.google = {
      id: env.GOOGLE_CLIENT_ID, secret: env.GOOGLE_CLIENT_SECRET,
      authorize: env.GOOGLE_AUTHORIZE_URL || 'https://accounts.google.com/o/oauth2/v2/auth',
      token: env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token',
      userinfo: env.GOOGLE_USERINFO_URL || 'https://openidconnect.googleapis.com/v1/userinfo',
    };
  }
  return out;
}

const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);

async function freeHandle(db, want) {
  const base = slug(want) || 'user';
  for (let n = 1; ; n++) {
    const h = n === 1 ? base : `${base}${n}`;
    if (!await db.get('SELECT 1 AS x FROM users WHERE handle = ?', [h])) return h;
  }
}

// the same person signing in again, or with a second provider whose email is verified on both, is one user
export async function upsertUser(db, { provider, pid, email, verified, name, login, avatar }) {
  pid = String(pid);
  const known = await db.get('SELECT user FROM identities WHERE provider = ? AND pid = ?', [provider, pid]);
  if (known) return db.get('SELECT * FROM users WHERE id = ?', [known.user]);
  const mail = email ? String(email).toLowerCase() : null;
  let userId = null;
  if (mail && verified) userId = (await db.get('SELECT user FROM identities WHERE email = ? AND verified = 1', [mail]))?.user || null;
  if (!userId) {
    userId = `u_${rand(9)}`;
    const handle = await freeHandle(db, login || (mail ? mail.split('@')[0] : name));
    await db.run('INSERT INTO users (id, name, handle, email, avatar, created) VALUES (?, ?, ?, ?, ?, ?)',
      [userId, name || login || handle, handle, mail, avatar || null, Date.now()]);
  }
  await db.run('INSERT INTO identities (provider, pid, user, email, verified) VALUES (?, ?, ?, ?, ?) ON CONFLICT(provider, pid) DO NOTHING',
    [provider, pid, userId, mail, verified ? 1 : 0]);
  return db.get('SELECT * FROM users WHERE id = ?', [userId]);
}

export async function newSession(db, userId) {
  const raw = rand();
  const now = Date.now();
  await db.run('INSERT INTO sessions (hash, user, created, seen, expires) VALUES (?, ?, ?, ?, ?)', [hash(raw), userId, now, now, now + SESSION_MS]);
  return raw;
}

export async function sessionUser(db, raw) {
  if (!raw) return null;
  const h = hash(raw), now = Date.now();
  const s = await db.get('SELECT user, expires FROM sessions WHERE hash = ?', [h]);
  if (!s || s.expires <= now) return null;
  await db.run('UPDATE sessions SET seen = ?, expires = ? WHERE hash = ?', [now, now + SESSION_MS, h]);
  return (await db.get('SELECT * FROM users WHERE id = ?', [s.user])) || null;
}

export const endSession = (db, raw) => db.run('DELETE FROM sessions WHERE hash = ?', [hash(raw)]);

export async function newToken(db, userId, label) {
  const raw = `mt_${rand()}`;
  await db.run('INSERT INTO tokens (hash, id, user, label, created, used) VALUES (?, ?, ?, ?, ?, NULL)',
    [hash(raw), `t_${rand(6)}`, userId, label || null, Date.now()]);
  return raw;
}

export async function tokenUser(db, raw) {
  if (!String(raw || '').startsWith('mt_')) return null;
  const h = hash(raw);
  const t = await db.get('SELECT user FROM tokens WHERE hash = ?', [h]);
  if (!t) return null;
  await db.run('UPDATE tokens SET used = ? WHERE hash = ?', [Date.now(), h]);
  return (await db.get('SELECT * FROM users WHERE id = ?', [t.user])) || null;
}
