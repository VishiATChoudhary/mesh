// Accounts on a hub: users, their sign-in identities, browser sessions and CLI tokens. Session ids and tokens
// are stored only as sha256 hashes, so a leaked database cannot be used to sign in.
import crypto from 'node:crypto';
import { autoJoin } from './orgs.mjs';

export const ACCOUNTS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT, handle TEXT UNIQUE, email TEXT, avatar TEXT, created INTEGER);
  CREATE TABLE IF NOT EXISTS identities (
    provider TEXT, pid TEXT, user TEXT, email TEXT, verified INTEGER DEFAULT 0, login TEXT, PRIMARY KEY (provider, pid));
  CREATE INDEX IF NOT EXISTS identities_user ON identities (user);
  CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, user TEXT, created INTEGER, seen INTEGER, expires INTEGER);
  CREATE TABLE IF NOT EXISTS tokens (hash TEXT PRIMARY KEY, id TEXT, user TEXT, label TEXT, created INTEGER, used INTEGER);
  CREATE INDEX IF NOT EXISTS tokens_user ON tokens (user);
  CREATE TABLE IF NOT EXISTS devices (
    code TEXT PRIMARY KEY, user_code TEXT UNIQUE, label TEXT, user TEXT, token TEXT, created INTEGER, expires INTEGER);
  CREATE TABLE IF NOT EXISTS oauth_states (state TEXT PRIMARY KEY, provider TEXT, verifier TEXT, next TEXT, created INTEGER);
  CREATE TABLE IF NOT EXISTS ratelimit (key TEXT, window INTEGER, n INTEGER, PRIMARY KEY (key, window));
  CREATE TABLE IF NOT EXISTS email_codes (
    email TEXT PRIMARY KEY, hash TEXT, ticket TEXT, tries INTEGER DEFAULT 0, expires INTEGER, day INTEGER, sent INTEGER DEFAULT 0);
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
  // sign-in by a code sent to an email address: the key of the mail service (Resend) and the address it sends from
  if (env.RESEND_API_KEY) {
    if (!env.MAIL_FROM) throw new Error('RESEND_API_KEY is set but MAIL_FROM is missing');
    out.email = { key: env.RESEND_API_KEY, from: env.MAIL_FROM, api: env.MAIL_API_URL || 'https://api.resend.com/emails' };
  }
  // MESH_SIGNIN_OFF=google (or a comma list) takes a way to sign in off the page while its keys stay in place,
  // for when a provider is not ready on this address yet
  for (const name of String(env.MESH_SIGNIN_OFF || '').split(',')) delete out[name.trim().toLowerCase()];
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
  const gh = provider === 'github' && login ? String(login).toLowerCase() : null;
  const mail = email ? String(email).toLowerCase() : null;
  if (known) { // the provider's word now: an address can change or become verified (GitHub logins change too); never relinked
    await db.run('UPDATE identities SET email = ?, verified = ?, login = COALESCE(?, login) WHERE provider = ? AND pid = ?', [mail, verified ? 1 : 0, gh, provider, pid]);
    return db.get('SELECT * FROM users WHERE id = ?', [known.user]);
  }
  let userId = null;
  if (mail && verified) userId = (await db.get('SELECT user FROM identities WHERE email = ? AND verified = 1', [mail]))?.user || null;
  if (!userId) {
    userId = `u_${rand(9)}`;
    const handle = await freeHandle(db, login || (mail ? mail.split('@')[0] : name));
    await db.run('INSERT INTO users (id, name, handle, email, avatar, created) VALUES (?, ?, ?, ?, ?, ?)',
      [userId, name || login || handle, handle, mail, avatar || null, Date.now()]);
  }
  await db.run('INSERT INTO identities (provider, pid, user, email, verified, login) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(provider, pid) DO NOTHING',
    [provider, pid, userId, mail, verified ? 1 : 0, gh]);
  return db.get('SELECT * FROM users WHERE id = ?', [userId]);
}

export async function newSession(db, userId) {
  const raw = rand();
  const now = Date.now();
  await db.run('INSERT INTO sessions (hash, user, created, seen, expires) VALUES (?, ?, ?, ?, ?)', [hash(raw), userId, now, now, now + SESSION_MS]);
  return raw;
}

// "last used" times are kept to the hour or so: writing them on every request made each read cost a write. Failing to
// keep one never signs anybody out.
const SEEN_MS = 3600_000, USED_MS = 10 * 60_000;
const note = (p) => p.catch((e) => console.error('last-used time not kept:', e.message));

export async function sessionUser(db, raw) {
  if (!raw) return null;
  const h = hash(raw), now = Date.now();
  const r = await db.get('SELECT u.*, s.seen AS _seen, s.expires AS _expires FROM sessions s JOIN users u ON u.id = s.user WHERE s.hash = ?', [h]);
  if (!r || r._expires <= now) return null;
  const { _seen, _expires, ...user } = r;
  if (now - _seen > SEEN_MS) await note(db.run('UPDATE sessions SET seen = ?, expires = ? WHERE hash = ?', [now, now + SESSION_MS, h]));
  return user;
}

export const endSession = (db, raw) => db.run('DELETE FROM sessions WHERE hash = ?', [hash(raw)]);

export async function newToken(db, userId, label) {
  const raw = `mt_${rand()}`;
  await db.run('INSERT INTO tokens (hash, id, user, label, created, used) VALUES (?, ?, ?, ?, ?, NULL)',
    [hash(raw), `t_${rand(6)}`, userId, label || null, Date.now()]);
  return raw;
}

// who a token belongs to, with the token's id and label
async function tokenOwner(db, raw) {
  const h = hash(raw), now = Date.now();
  const r = await db.get('SELECT u.*, t.id AS _id, t.label AS _label, t.used AS _used FROM tokens t JOIN users u ON u.id = t.user WHERE t.hash = ?', [h]);
  if (!r) return null;
  const { _id, _label, _used, ...user } = r;
  if (!_used || now - _used > USED_MS) await note(db.run('UPDATE tokens SET used = ? WHERE hash = ?', [now, h]));
  return { user, device: _id, label: String(_label || '') };
}
export const tokenDevice = async (db, raw) => (String(raw || '').startsWith('mt_') ? tokenOwner(db, raw) : null);
export const tokenUser = async (db, raw) => (await tokenDevice(db, raw))?.user || null;

// A key for one agent that lives in an app or in the cloud (Muse, Instinct, a Grok Bot connector): it opens the hub's
// MCP endpoint (/mcp) and nothing else. It is listed and revoked with the machine tokens.
export async function newAgentKey(db, userId, name) {
  const raw = `ma_${rand()}`;
  await db.run('INSERT INTO tokens (hash, id, user, label, created, used) VALUES (?, ?, ?, ?, ?, NULL)',
    [hash(raw), `t_${rand(6)}`, userId, `agent:${name}`, Date.now()]);
  return raw;
}
export async function agentKeyUser(db, raw) {
  if (!String(raw || '').startsWith('ma_')) return null;
  const t = await tokenOwner(db, raw);
  return t?.label.startsWith('agent:') ? { user: t.user, device: t.device, name: t.label.slice(6) } : null;
}

export const tokenList = (db, userId) =>
  db.all('SELECT id, label, created, used FROM tokens WHERE user = ? ORDER BY created, id', [userId]);

export async function revokeToken(db, userId, id) {
  return (await db.run('DELETE FROM tokens WHERE id = ? AND user = ?', [String(id || ''), userId])).changes > 0;
}

// ---- CLI sign-in (device flow): the CLI gets a secret device code and shows a short user code; a signed-in
// browser approves the user code; the CLI's next poll collects a new token. Only a hash of the device code is
// stored, and the token is minted at collection, so no raw token ever sits in the database.
const DEVICE_MS = 10 * 60 * 1000;
const USER_CODE_LETTERS = 'BCDFGHJKLMNPQRSTVWXZ'; // no vowels, so no words and no lookalikes
const userCode = () => {
  const c = Array.from({ length: 8 }, () => USER_CODE_LETTERS[crypto.randomInt(USER_CODE_LETTERS.length)]).join('');
  return `${c.slice(0, 4)}-${c.slice(4)}`;
};

export async function startDevice(db, label, origin) {
  const now = Date.now(), code = rand(32);
  await db.run('DELETE FROM devices WHERE expires < ?', [now]);
  for (let i = 0; ; i++) {
    const uc = userCode();
    try {
      await db.run('INSERT INTO devices (code, user_code, label, user, token, created, expires) VALUES (?, ?, ?, NULL, NULL, ?, ?)',
        [hash(code), uc, String(label || '').slice(0, 60) || 'a terminal', now, now + DEVICE_MS]);
      return { code, user_code: uc, url: `${origin}/device`, interval: 2, expires_in: DEVICE_MS / 1000 };
    } catch (e) { if (i >= 5) throw e; } // a user code already in use: draw another
  }
}

const userCodeOf = (raw) => {
  const letters = String(raw || '').toUpperCase().replace(/[^A-Z]/g, '');
  return letters.length === 8 ? `${letters.slice(0, 4)}-${letters.slice(4)}` : null;
};

// a signed-in person confirms the code shown by their CLI; null when no live, unclaimed device has it
export async function approveDevice(db, userId, raw) {
  const uc = userCodeOf(raw);
  if (!uc) return null;
  const r = await db.run('UPDATE devices SET user = ? WHERE user_code = ? AND user IS NULL AND expires > ?', [userId, uc, Date.now()]);
  if (!r.changes) return null;
  return { label: (await db.get('SELECT label FROM devices WHERE user_code = ?', [uc]))?.label ?? null };
}

// what the browser shows before approving: which machine asked and how long ago, so a code someone else started stands out
export async function checkDevice(db, raw) {
  const uc = userCodeOf(raw);
  const d = uc && await db.get('SELECT label, created FROM devices WHERE user_code = ? AND user IS NULL AND expires > ?', [uc, Date.now()]);
  return d ? { label: d.label, age_s: Math.max(0, Math.floor((Date.now() - d.created) / 1000)) } : null;
}

// the CLI's poll: {pending}, {error: 'expired'} (also for codes never issued or already collected), or the token, once
export async function collectDevice(db, rawCode) {
  if (!rawCode || typeof rawCode !== 'string') return { error: 'expired' };
  const h = hash(rawCode);
  const d = await db.get('SELECT label, user, expires FROM devices WHERE code = ?', [h]);
  if (!d) return { error: 'expired' };
  if (d.expires <= Date.now()) { await db.run('DELETE FROM devices WHERE code = ?', [h]); return { error: 'expired' }; }
  if (!d.user) return { pending: true };
  // whoever deletes the row owns the token: two polls at once cannot both mint one
  if (!(await db.run('DELETE FROM devices WHERE code = ? AND user IS NOT NULL', [h])).changes) return { error: 'expired' };
  const user = await db.get('SELECT * FROM users WHERE id = ?', [d.user]);
  if (!user) return { error: 'expired' };
  const token = await newToken(db, user.id, d.label);
  const { id } = await db.get('SELECT id FROM tokens WHERE hash = ?', [hash(token)]);
  // a person who signed up before their domain was verified joins when they next use the CLI; the token is minted
  // and the device row spent already, so a failure here must not lose it: it is tried again at the next sign-in
  try { await autoJoin(db, user); } catch (e) { console.error('auto-join after device sign-in failed:', e.message); }
  return { token, id, user };
}

// ---- rate limits kept in the database: serverless instances share no memory. A fixed window per key.
export const RATE_WINDOW_MS = 10 * 60 * 1000;
export async function rateLimited(db, key, limit) {
  const window = Math.floor(Date.now() / RATE_WINDOW_MS);
  await db.run('INSERT INTO ratelimit (key, window, n) VALUES (?, ?, 1) ON CONFLICT(key, window) DO UPDATE SET n = n + 1', [key, window]);
  const { n } = await db.get('SELECT n FROM ratelimit WHERE key = ? AND window = ?', [key, window]);
  if (n === 1) await db.run('DELETE FROM ratelimit WHERE window < ?', [window - 1]); // first hit of a key: tidy old windows
  return n > limit;
}

// ---- sign-in with GitHub or Google (authorization code flow; Google also with PKCE)
const STATE_MS = 10 * 60 * 1000;
const authError = (code, message) => Object.assign(new Error(message), { code });

// only a path on this hub: a leading single slash, nothing a browser could read as another host
export const safeNext = (next) => {
  const n = String(next ?? '');
  return /^\/(?![/\\])[^\u0000-\u001f\\]*$/.test(n) ? n : '/app';
};

export { autoJoin };

export async function startAuth(db, provider, cfg, next, origin) {
  const state = rand(24), verifier = rand(32);
  await db.run('DELETE FROM oauth_states WHERE created < ?', [Date.now() - STATE_MS]);
  await db.run('INSERT INTO oauth_states (state, provider, verifier, next, created) VALUES (?, ?, ?, ?, ?)',
    [state, provider, provider === 'google' ? verifier : null, safeNext(next), Date.now()]);
  const q = new URLSearchParams({ client_id: cfg.id, redirect_uri: `${origin}/auth/${provider}/callback`, state });
  if (provider === 'github') q.set('scope', 'read:user user:email');
  else {
    q.set('response_type', 'code');
    q.set('scope', 'openid email profile');
    q.set('code_challenge', crypto.createHash('sha256').update(verifier).digest('base64url'));
    q.set('code_challenge_method', 'S256');
  }
  return `${cfg.authorize}?${q}`;
}

async function call(url, init) {
  let r;
  try { r = await fetch(url, { ...init, signal: AbortSignal.timeout(10_000) }); } catch { throw authError(502, 'the sign-in provider could not be reached'); }
  const body = await r.json().catch(() => null);
  if (!r.ok || !body) throw authError(502, 'the sign-in provider refused the request');
  return body;
}

// returns { user, next }; throws an error with a 4xx/5xx code and a message that never contains a secret or code
export async function finishAuth(db, provider, cfg, query, origin) {
  const state = String(query.state || '');
  const row = state ? await db.get('SELECT * FROM oauth_states WHERE state = ?', [state]) : null;
  // a state is spent the moment it is looked at, whatever happens next; deleting decides who used it first
  const spent = row ? (await db.run('DELETE FROM oauth_states WHERE state = ?', [state])).changes === 1 : false;
  if (!row || !spent || row.provider !== provider || row.created < Date.now() - STATE_MS) throw authError(400, 'this sign-in link is invalid or has expired: start again');
  if (query.error || !query.code) throw authError(400, 'sign-in was cancelled');
  const redirect_uri = `${origin}/auth/${provider}/callback`;
  const code = String(query.code);
  let profile;
  if (provider === 'github') {
    const t = await call(cfg.token, {
      method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: cfg.id, client_secret: cfg.secret, code, redirect_uri }),
    });
    if (!t.access_token) throw authError(400, 'GitHub did not accept the sign-in');
    const h = { authorization: `Bearer ${t.access_token}`, accept: 'application/json', 'user-agent': 'mesh-hub' };
    const u = await call(`${cfg.api}/user`, { headers: h });
    const emails = await call(`${cfg.api}/user/emails`, { headers: h });
    // only the primary email counts, and only as proof of identity when GitHub has verified it
    const primary = Array.isArray(emails) ? emails.find((e) => e.primary) : null;
    if (u.id === undefined || u.id === null) throw authError(502, 'GitHub sent no account id');
    profile = { provider, pid: u.id, email: primary?.email || null, verified: Boolean(primary?.verified), name: u.name, login: u.login, avatar: u.avatar_url };
  } else {
    const t = await call(cfg.token, {
      method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: cfg.id, client_secret: cfg.secret, code, redirect_uri, grant_type: 'authorization_code', code_verifier: row.verifier || '' }),
    });
    if (!t.access_token) throw authError(400, 'Google did not accept the sign-in');
    const u = await call(cfg.userinfo, { headers: { authorization: `Bearer ${t.access_token}`, accept: 'application/json' } });
    if (!u.sub) throw authError(502, 'Google sent no account id');
    profile = { provider, pid: u.sub, email: u.email || null, verified: u.email_verified === true || u.email_verified === 'true', name: u.name, avatar: u.picture };
  }
  const user = await upsertUser(db, profile);
  await autoJoin(db, user);
  return { user, next: safeNext(row.next) };
}

// ---- sign-in with a code sent by email. Whoever can read the mailbox owns the address, so the identity is a
// verified one: it links to the same person's GitHub or Google account when that has the same verified email.
// Only a hash of the code is stored. A code lasts ten minutes and five wrong guesses, an address gets a dozen
// codes a day, and the code only counts in the browser that asked for it (the ticket cookie).
const CODE_MS = 10 * 60 * 1000;
const CODE_TRIES = 5;
const CODES_PER_DAY = 12;
const DAY_MS = 24 * 3600 * 1000;

export const emailOf = (raw) => {
  const e = String(raw ?? '').trim().toLowerCase();
  return e.length <= 254 && /^[^\s@<>()\[\],;:"\\]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(e) ? e : null;
};

export async function sendMail(cfg, to, subject, text, html) {
  if (typeof cfg.send === 'function') return cfg.send(to, subject, text, html); // tests and local development
  let r;
  try {
    r = await fetch(cfg.api, {
      method: 'POST', headers: { authorization: `Bearer ${cfg.key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: cfg.from, to: [to], subject, text, ...(html ? { html } : {}) }), signal: AbortSignal.timeout(10_000),
    });
  } catch { throw authError(502, 'the email could not be sent: try again'); }
  if (!r.ok) { console.error('mail service refused:', r.status); throw authError(502, 'the email could not be sent: try again'); }
}

// returns the ticket for the browser's cookie; says nothing about whether the address already has an account
export async function startEmail(db, cfg, rawEmail, origin) {
  const email = emailOf(rawEmail);
  if (!email) throw authError(400, 'that does not look like an email address');
  const now = Date.now(), day = Math.floor(now / DAY_MS);
  await db.run('DELETE FROM email_codes WHERE day < ?', [day - 1]);
  const row = await db.get('SELECT day, sent FROM email_codes WHERE email = ?', [email]);
  const sent = row && row.day === day ? row.sent : 0;
  if (sent >= CODES_PER_DAY) throw authError(429, 'too many codes were sent to this address today: try again tomorrow, or sign in another way');
  const code = String(crypto.randomInt(1_000_000)).padStart(6, '0'), ticket = rand(24);
  await db.run(`INSERT INTO email_codes (email, hash, ticket, tries, expires, day, sent) VALUES (?, ?, ?, 0, ?, ?, ?)
    ON CONFLICT(email) DO UPDATE SET hash = excluded.hash, ticket = excluded.ticket, tries = 0, expires = excluded.expires, day = excluded.day, sent = excluded.sent`,
    [email, hash(`${email}:${code}`), hash(ticket), now + CODE_MS, day, sent + 1]);
  const host = new URL(origin).host;
  await sendMail(cfg, email, `${code} is your Mesh sign-in code`,
    `Your Mesh sign-in code is ${code}\n\nEnter it on ${host} to sign in. It works for 10 minutes, once.\n\nIf you did not ask for it, ignore this email: nobody can sign in without the code, and nobody at Mesh will ever ask you for it.\n`);
  return { ticket };
}

const sameHash = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

// returns { user }; a wrong code costs one of the five guesses, and the fifth spends the code
export async function finishEmail(db, rawEmail, rawCode, ticket) {
  const email = emailOf(rawEmail), code = String(rawCode ?? '').replace(/\D/g, '');
  const stale = authError(400, 'that code has expired: ask for a new one');
  if (!email || code.length !== 6) throw authError(400, 'enter the six digits from the email');
  const row = await db.get('SELECT hash, ticket, tries, expires FROM email_codes WHERE email = ?', [email]);
  if (!row?.hash || row.expires <= Date.now()) throw stale;
  if (!ticket || !sameHash(hash(ticket), row.ticket)) throw authError(400, 'this code was asked for in another browser: enter it there, or ask for a new one here');
  // the guess is counted before it is checked, so guesses made at once cannot share one count
  const counted = await db.run('UPDATE email_codes SET tries = tries + 1 WHERE email = ? AND hash = ? AND tries < ?', [email, row.hash, CODE_TRIES]);
  if (!counted.changes) { await db.run('UPDATE email_codes SET hash = NULL WHERE email = ? AND hash = ?', [email, row.hash]); throw authError(400, 'too many wrong codes: ask for a new one'); }
  if (!sameHash(hash(`${email}:${code}`), row.hash)) throw authError(400, 'that code is not right');
  // a code is spent by whoever clears it first; the row stays for the day's count
  if (!(await db.run('UPDATE email_codes SET hash = NULL WHERE email = ? AND hash = ?', [email, row.hash])).changes) throw stale;
  const user = await upsertUser(db, { provider: 'email', pid: email, email, verified: true });
  await autoJoin(db, user);
  return { user };
}

export const EMAIL_MS = CODE_MS;
export function emailCookie(ticket, { secure }) {
  return `mesh_email=${ticket || ''}; HttpOnly; ${secure ? 'Secure; ' : ''}SameSite=Lax; Path=/auth; Max-Age=${ticket ? CODE_MS / 1000 : 0}`;
}

export const SESSION_COOKIE = 'mesh_session';

export function readCookie(req, name = SESSION_COOKIE) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

// Secure everywhere except plain http on this machine, where browsers would otherwise drop the cookie
export function sessionCookie(raw, { secure }) {
  return `${SESSION_COOKIE}=${raw}; HttpOnly; ${secure ? 'Secure; ' : ''}SameSite=Lax; Path=/; Max-Age=${raw ? SESSION_MS / 1000 : 0}`;
}

// binds a sign-in to the browser that began it: the callback must carry the state it was given
export function oauthCookie(state, { secure }) {
  return `mesh_oauth=${state || ''}; HttpOnly; ${secure ? 'Secure; ' : ''}SameSite=Lax; Path=/auth; Max-Age=${state ? STATE_MS / 1000 : 0}`;
}

export const userView = (u) => ({ id: u.id, name: u.name, handle: u.handle, email: u.email, avatar: u.avatar });
