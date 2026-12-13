// Accounts storage: identities link by verified email, sessions and tokens are stored hashed, and a hub
// without sign-in providers keeps working exactly as before.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { createHub, CLIENT_FILES } from '../hub.mjs';
import { startFake } from './fake-oauth.mjs';
import { providersFromEnv, upsertUser, newSession, sessionUser, endSession, newToken, tokenUser, hash } from '../accounts.mjs';

const fake = { id: 'x', secret: 'y', authorize: 'http://x/a', token: 'http://x/t', api: 'http://x/api', userinfo: 'http://x/u' };
let hub, db, url;
const post = (route, body = {}, token) => fetch(`${url}/v1/${route}`, {
  method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body),
});
const serve = async (h) => { await new Promise((r) => h.server.listen(0, '127.0.0.1', r)); return `http://127.0.0.1:${h.server.address().port}`; };
const stop = async (h) => { h.server.closeAllConnections(); await new Promise((r) => h.server.close(r)); };

before(async () => {
  hub = createHub({ db: ':memory:', secret: 'test', providers: { github: fake, google: fake } });
  url = await serve(hub);
  await hub.ready();
  db = hub.db;
});
after(() => stop(hub));

test('upsertUser links by verified email only, with unique handles', async () => {
  const a = await upsertUser(db, { provider: 'github', pid: 42, email: 'Kaan@x.com', verified: true, name: 'Kaan', login: 'kaan' });
  const again = await upsertUser(db, { provider: 'github', pid: 42, email: 'kaan@x.com', verified: true, name: 'Kaan', login: 'kaan' });
  assert.equal(again.id, a.id);
  const g = await upsertUser(db, { provider: 'google', pid: 'g1', email: 'kaan@x.com', verified: true, name: 'Kaan' });
  assert.equal(g.id, a.id);
  const unverified = await upsertUser(db, { provider: 'github', pid: 43, email: 'kaan@x.com', verified: false, name: 'Kaan', login: 'kaan' });
  assert.notEqual(unverified.id, a.id);
  assert.equal(a.handle, 'kaan');
  assert.equal(unverified.handle, 'kaan2');
});

test('sessions: valid, ended, expired', async () => {
  const u = await upsertUser(db, { provider: 'github', pid: 7, verified: true, login: 'sess' });
  const raw = await newSession(db, u.id);
  assert.equal((await sessionUser(db, raw)).id, u.id);
  assert.notEqual((await db.get('SELECT hash FROM sessions WHERE user = ?', [u.id])).hash, raw);
  await endSession(db, raw);
  assert.equal(await sessionUser(db, raw), null);
  const old = await newSession(db, u.id);
  await db.run('UPDATE sessions SET expires = ? WHERE hash = ?', [Date.now() - 1, hash(old)]);
  assert.equal(await sessionUser(db, old), null);
  assert.equal(await sessionUser(db, 'nope'), null);
});

test('tokens are stored only as hashes and resolve to the user', async () => {
  const u = await upsertUser(db, { provider: 'github', pid: 8, verified: true, login: 'tok' });
  const raw = await newToken(db, u.id, 'laptop');
  assert.match(raw, /^mt_/);
  const rows = await db.all('SELECT hash FROM tokens');
  assert.ok(rows.length && rows.every((r) => r.hash !== raw));
  assert.equal((await tokenUser(db, raw)).id, u.id);
  assert.ok((await db.get('SELECT used FROM tokens WHERE hash = ?', [hash(raw)])).used);
  assert.equal(await tokenUser(db, 'mt_wrong'), null);
});

test('accounts mode: member tokens get 401, account tokens pass auth', async () => {
  assert.equal(hub.accounts, true);
  assert.equal((await post('teams', { team: 'T', name: 'a' })).status, 403); // anonymous teams are off: sign in instead
  const body = Buffer.from(JSON.stringify({ k: 'member', m: 'x', t: 'y' })).toString('base64url');
  const member = `${body}.${crypto.createHmac('sha256', 'test').update(body).digest('base64url')}`;
  const r = await post('agents', {}, member);
  assert.equal(r.status, 401);
  assert.match((await r.json()).error, /mesh login/);
  const u = await upsertUser(db, { provider: 'github', pid: 9, verified: true, login: 'auth' });
  const raw = await newToken(db, u.id, 'cli');
  const ok = await post('agents', {}, raw);
  assert.equal(ok.status, 200);
  assert.deepEqual((await ok.json()).agents, []);
});

test('without providers the hub is unchanged', async () => {
  const h = createHub({ db: ':memory:', secret: 'test' });
  const u = await serve(h);
  try {
    assert.equal(h.accounts, false);
    const r = await fetch(`${u}/v1/teams`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ team: 'T', name: 'a' }) });
    assert.equal(r.status, 200);
    assert.ok((await r.json()).token);
  } finally { await stop(h); }
});

test('every relative import of hub.mjs is downloadable by installed clients', () => {
  const src = fs.readFileSync(new URL('../hub.mjs', import.meta.url), 'utf8');
  const rel = [...src.matchAll(/^\s*import\s[^;]*?from\s+'\.\/([^']+)'/gm)].map((m) => m[1]);
  assert.ok(rel.includes('accounts.mjs'));
  for (const f of rel) assert.ok(CLIENT_FILES.includes(f), `${f} missing from CLIENT_FILES`);
});

test('providersFromEnv: an id turns accounts on, an id without its secret throws', () => {
  assert.deepEqual(providersFromEnv({}), {});
  const p = providersFromEnv({ GITHUB_CLIENT_ID: 'i', GITHUB_CLIENT_SECRET: 's' });
  assert.ok(p.github && !p.google);
  assert.throws(() => providersFromEnv({ GITHUB_CLIENT_ID: 'secretvalue' }), (e) => /GITHUB_CLIENT_SECRET/.test(e.message) && !/secretvalue/.test(e.message));
  assert.throws(() => providersFromEnv({ GOOGLE_CLIENT_ID: 'i' }), /GOOGLE_CLIENT_SECRET/);
  assert.deepEqual(providersFromEnv({ GITHUB_CLIENT_SECRET: 's' }), {}); // a secret alone does nothing
});

// ---- sign-in flows against a idp GitHub and Google
const GH = { id: 1001, login: 'kaan', name: 'Kaan', avatar: 'http://a/k.png', emails: [{ email: 'kaan@signin.test', primary: true, verified: true }, { email: 'other@x.test', primary: false, verified: true }] };
const GOOG = { sub: 'g-777', email: 'kaan@signin.test', email_verified: true, name: 'Kaan G', picture: 'http://a/g.png' };
const cookieOf = (r) => (r.headers.getSetCookie().find((c) => c.startsWith('mesh_session=')) || '').split(';')[0].slice('mesh_session='.length);
const me = (cookie) => fetch(`${authUrl}/v1/me`, { method: 'POST', headers: { cookie: `mesh_session=${cookie}`, origin: authUrl } });
let idp, authHub, authUrl;

before(async () => {
  idp = await startFake({ users: { github: GH, google: GOOG } });
  authHub = createHub({ db: ':memory:', secret: 'test', providers: idp.providers });
  authUrl = await serve(authHub);
  await authHub.ready();
});
after(async () => { await stop(authHub); await idp.close(); });

// start sign-in, return the provider redirect plus the state we must hand back
async function begin(provider, next) {
  const r = await fetch(`${authUrl}/auth/${provider}${next ? `?next=${encodeURIComponent(next)}` : ''}`, { redirect: 'manual' });
  assert.equal(r.status, 302);
  const loc = new URL(r.headers.get('location'));
  const state = loc.searchParams.get('state');
  const set = r.headers.getSetCookie().find((c) => c.startsWith('mesh_oauth='));
  assert.match(set, new RegExp(`^mesh_oauth=${state};`));
  assert.match(set, /HttpOnly/); assert.match(set, /SameSite=Lax/); assert.match(set, /Path=\/auth/); assert.match(set, /Max-Age=600/);
  states.set(state, `mesh_oauth=${state}`);
  return { loc, state };
}
// the browser that began sign-in sends its mesh_oauth cookie back; pass cookie to override
const states = new Map();
const callback = (provider, code, state, cookie = states.get(state)) => fetch(`${authUrl}/auth/${provider}/callback?code=${code}&state=${state}`, { redirect: 'manual', headers: cookie ? { cookie } : {} });

test('GitHub round trip ends in a session cookie and /v1/me', async () => {
  const { loc, state } = await begin('github', '/app/teams');
  assert.equal(loc.origin + loc.pathname, `${idp.url}/github/authorize`);
  assert.equal(loc.searchParams.get('client_id'), 'gh-id');
  assert.equal(loc.searchParams.get('redirect_uri'), `${authUrl}/auth/github/callback`);
  assert.ok(state && state.length >= 20);
  const r = await callback('github', 'code-github', state);
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), '/app/teams');
  const set = r.headers.getSetCookie().find((c) => c.startsWith('mesh_session='));
  assert.match(set, /HttpOnly/);
  assert.match(set, /SameSite=Lax/);
  assert.match(set, /Path=\//);
  assert.match(set, /Max-Age=2592000/);
  assert.doesNotMatch(set, /Secure/); // plain http on localhost
  const who = await (await me(cookieOf(r))).json();
  assert.equal(who.user.handle, 'kaan');
  assert.equal(who.user.email, 'kaan@signin.test');
  assert.equal(who.user.avatar, 'http://a/k.png');
  assert.deepEqual(who.orgs, []);
});

test('the cookie is Secure behind an https proxy', async () => {
  const r0 = await fetch(`${authUrl}/auth/github`, { redirect: 'manual', headers: { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'mesh.example' } });
  const loc = new URL(r0.headers.get('location'));
  assert.equal(loc.searchParams.get('redirect_uri'), 'https://mesh.example/auth/github/callback');
  assert.match(r0.headers.getSetCookie().find((c) => c.startsWith('mesh_oauth=')), /; Secure/);
  const r = await fetch(`${authUrl}/auth/github/callback?code=code-github&state=${loc.searchParams.get('state')}`, { redirect: 'manual', headers: { cookie: `mesh_oauth=${loc.searchParams.get('state')}`, 'x-forwarded-proto': 'https', 'x-forwarded-host': 'mesh.example' } });
  assert.match(r.headers.getSetCookie().find((c) => c.startsWith('mesh_session=')), /; Secure/);
});

test('Google round trip uses PKCE and links to the same user by verified email', async () => {
  const gh = await callback('github', 'code-github', (await begin('github')).state);
  const ghId = (await (await me(cookieOf(gh))).json()).user.id;
  const { loc, state } = await begin('google');
  assert.equal(loc.searchParams.get('code_challenge_method'), 'S256');
  assert.ok(loc.searchParams.get('code_challenge'));
  assert.equal(loc.searchParams.get('response_type'), 'code');
  const r = await callback('google', 'code-google', state);
  assert.equal(r.status, 302);
  assert.equal((await (await me(cookieOf(r))).json()).user.id, ghId);
  const tok = idp.calls.filter((c) => c.provider === 'google').at(-1);
  assert.ok(tok.code_verifier);
  const want = crypto.createHash('sha256').update(tok.code_verifier).digest('base64url');
  assert.equal(loc.searchParams.get('code_challenge'), want);
});

test('a callback with an unknown state is refused with no cookie', async () => {
  const r = await callback('github', 'code-github', 'never-issued');
  assert.equal(r.status, 400);
  assert.equal(r.headers.getSetCookie().filter((c) => c.startsWith('mesh_session=')).length, 0);
  assert.equal((await callback('github', 'code-github', '')).status, 400);
  assert.equal((await fetch(`${authUrl}/auth/github/callback`, { redirect: 'manual' })).status, 400);
});

test('a state works once, only for its provider, and not after ten minutes', async () => {
  const { state } = await begin('github');
  assert.equal((await callback('github', 'code-github', state)).status, 302);
  const again = await callback('github', 'code-github', state);
  assert.equal(again.status, 400);
  assert.equal(again.headers.getSetCookie().filter((c) => c.startsWith('mesh_session=')).length, 0);
  const other = (await begin('github')).state;
  assert.equal((await callback('google', 'code-google', other)).status, 400); // wrong provider
  const old = (await begin('github')).state;
  await authHub.db.run('UPDATE oauth_states SET created = ? WHERE state = ?', [Date.now() - 11 * 60_000, old]);
  const late = await callback('github', 'code-github', old);
  assert.equal(late.status, 400);
  assert.equal(late.headers.getSetCookie().filter((c) => c.startsWith('mesh_session=')).length, 0);
});

test('a bad code, or the user denying access, gives no cookie', async () => {
  const bad = await callback('github', 'wrong', (await begin('github')).state);
  assert.ok(bad.status >= 400);
  assert.equal(bad.headers.getSetCookie().filter((c) => c.startsWith('mesh_session=')).length, 0);
  const denied = await fetch(`${authUrl}/auth/github/callback?error=access_denied&state=${(await begin('github')).state}`, { redirect: 'manual' });
  assert.equal(denied.status, 400);
  assert.equal(denied.headers.getSetCookie().filter((c) => c.startsWith('mesh_session=')).length, 0);
});

test('a GitHub user with only an unverified email becomes a separate user', async () => {
  idp.setUser({ github: { id: 2002, login: 'kaan', name: 'Imposter', emails: [{ email: 'kaan@signin.test', primary: true, verified: false }] } });
  try {
    const r = await callback('github', 'code-github', (await begin('github')).state);
    const who = (await (await me(cookieOf(r))).json()).user;
    const real = await authHub.db.get("SELECT user FROM identities WHERE provider = 'github' AND pid = '1001'");
    assert.notEqual(who.id, real.user);
    assert.equal(who.handle, 'kaan2');
  } finally { idp.setUser({ github: GH }); }
});

test('a Google user whose email is not verified is not linked', async () => {
  idp.setUser({ google: { sub: 'g-evil', email: 'kaan@signin.test', email_verified: false, name: 'Evil' } });
  try {
    const gh = await callback('github', 'code-github', (await begin('github')).state);
    const ghId = (await (await me(cookieOf(gh))).json()).user.id;
    const r = await callback('google', 'code-google', (await begin('google')).state);
    assert.notEqual((await (await me(cookieOf(r))).json()).user.id, ghId);
  } finally { idp.setUser({ google: GOOG }); }
});

test('next must be a same-origin path, otherwise /app', async () => {
  for (const next of ['https://evil.example', '//evil.example', '/\\evil.example', 'javascript:alert(1)', 'app']) {
    const { state } = await begin('github', next);
    assert.equal((await callback('github', 'code-github', state)).headers.get('location'), '/app', next);
  }
  assert.equal((await callback('github', 'code-github', (await begin('github')).state)).headers.get('location'), '/app');
});

test('unknown or unconfigured providers are 404', async () => {
  assert.equal((await fetch(`${authUrl}/auth/gitlab`, { redirect: 'manual' })).status, 404);
  assert.equal((await fetch(`${authUrl}/auth/gitlab/callback?code=a&state=b`, { redirect: 'manual' })).status, 404);
  assert.equal((await fetch(`${authUrl}/auth/__proto__`, { redirect: 'manual' })).status, 404);
  const only = createHub({ db: ':memory:', secret: 't', providers: { github: idp.providers.github } });
  const u = await serve(only);
  try { assert.equal((await fetch(`${u}/auth/google`, { redirect: 'manual' })).status, 404); } finally { await stop(only); }
});

test('POST /auth/logout ends the session and clears the cookie; /v1/me is then 401', async () => {
  const r = await callback('github', 'code-github', (await begin('github')).state);
  const sid = cookieOf(r);
  assert.equal((await me(sid)).status, 200);
  const out = await fetch(`${authUrl}/auth/logout`, { method: 'POST', headers: { cookie: `mesh_session=${sid}`, origin: authUrl } });
  assert.equal(out.status, 200);
  assert.match(out.headers.getSetCookie().find((c) => c.startsWith('mesh_session=')), /Max-Age=0/);
  assert.equal((await me(sid)).status, 401);
  assert.equal((await fetch(`${authUrl}/auth/logout`, { method: 'POST' })).status, 200); // no session: still fine
  assert.equal((await fetch(`${authUrl}/auth/logout`)).status, 404); // not a GET
});

test('/v1/me takes a bearer account token, and refuses anonymous, forged and member credentials', async () => {
  const u = await upsertUser(authHub.db, { provider: 'github', pid: 5005, verified: true, login: 'tokme', email: 'tok@signin.test' });
  const raw = await newToken(authHub.db, u.id, 'cli');
  const ok = await fetch(`${authUrl}/v1/me`, { method: 'POST', headers: { authorization: `Bearer ${raw}` } });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).user.handle, 'tokme');
  assert.equal((await fetch(`${authUrl}/v1/me`, { method: 'POST' })).status, 401);
  assert.equal((await me('forged')).status, 401);
  assert.equal((await fetch(`${authUrl}/v1/me`, { method: 'POST', headers: { authorization: 'Bearer mt_forged' } })).status, 401);
  assert.equal((await fetch(`${authUrl}/v1/me`)).status, 404);
});

test('/auth routes do not exist on a hub without providers', async () => {
  const h = createHub({ db: ':memory:', secret: 't' });
  const u = await serve(h);
  try {
    assert.equal((await fetch(`${u}/auth/github`, { redirect: 'manual' })).status, 404);
    assert.equal((await fetch(`${u}/v1/me`, { method: 'POST' })).status, 404);
  } finally { await stop(h); }
});

test('login CSRF: a callback without this browser\'s mesh_oauth cookie is refused and does not spend the state', async () => {
  const { state } = await begin('github');
  for (const cookie of [null, 'mesh_oauth=someone-elses-state', 'mesh_oauth=']) {
    const r = await callback('github', 'code-github', state, cookie);
    assert.equal(r.status, 400);
    assert.equal(r.headers.getSetCookie().filter((c) => c.startsWith('mesh_session=')).length, 0);
  }
  const ok = await callback('github', 'code-github', state); // the real browser can still finish
  assert.equal(ok.status, 302);
  assert.ok(cookieOf(ok));
  assert.match(ok.headers.getSetCookie().find((c) => c.startsWith('mesh_oauth=')), /Max-Age=0/);
});

// ---- CLI device flow, token management, CSRF and rate limits
let ipn = 0;
const fresh = () => `10.9.${Math.floor(++ipn / 250)}.${ipn % 250}`; // each test gets its own client address
const asCookie = async (login) => {
  const u = await upsertUser(authHub.db, { provider: 'github', pid: `dev-${login}`, verified: true, login, email: `${login}@signin.test` });
  return { user: u, cookie: `mesh_session=${await newSession(authHub.db, u.id)}` };
};
const call = (route, body, { cookie, token, origin = authUrl, ip = fresh() } = {}) => fetch(`${authUrl}/v1/${route}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, ...(cookie ? { cookie } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...(origin ? { origin } : {}) },
  body: JSON.stringify(body || {}),
});

test('device flow: create, poll pending, approve with the cookie, token once, then 400', async () => {
  const { cookie, user } = await asCookie('devone');
  const made = await (await call('device', { label: 'work laptop' })).json();
  assert.match(made.user_code, /^[BCDFGHJKLMNPQRSTVWXZ]{4}-[BCDFGHJKLMNPQRSTVWXZ]{4}$/);
  assert.equal(made.url, `${authUrl}/device`);
  assert.equal(made.interval, 2);
  assert.equal(made.expires_in, 600);
  assert.ok(made.code.length >= 32);
  const stored = await authHub.db.get('SELECT * FROM devices WHERE user_code = ?', [made.user_code]);
  assert.notEqual(stored.code, made.code); // only a hash of the device code is kept
  assert.deepEqual(await (await call('device/token', { code: made.code })).json(), { pending: true });
  const ok = await call('device/approve', { user_code: made.user_code.toLowerCase().replace('-', ' ') }, { cookie });
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { ok: true, label: 'work laptop' });
  assert.equal(await authHub.db.get('SELECT token FROM devices WHERE user_code = ?', [made.user_code]).then((r) => r.token), null); // no raw token at rest
  const got = await (await call('device/token', { code: made.code })).json();
  assert.match(got.token, /^mt_/);
  assert.equal(got.user.handle, 'devone');
  assert.equal(got.user.id, user.id);
  const row = await authHub.db.get('SELECT id, label, user FROM tokens WHERE hash = ?', [hash(got.token)]);
  assert.equal(got.id, row.id);
  assert.equal(row.label, 'work laptop');
  assert.equal((await authHub.db.get('SELECT COUNT(*) AS n FROM devices WHERE code = ?', [hash(made.code)])).n, 0);
  assert.equal((await call('device/token', { code: made.code })).status, 400);
  // the token works as a bearer
  const who = await call('me', {}, { token: got.token });
  assert.equal((await who.json()).user.handle, 'devone');
});

test('device flow refusals: approve needs a cookie, a known live code, and cannot be replayed', async () => {
  const { cookie } = await asCookie('devref');
  const mk = async (label) => (await (await call('device', { label })).json());
  const a = await mk('a');
  assert.equal((await call('device/approve', { user_code: a.user_code })).status, 401); // anonymous
  assert.equal((await call('device/approve', { user_code: a.user_code }, { cookie: 'mesh_session=forged' })).status, 401);
  assert.equal((await call('device/approve', { user_code: 'BBBB-BBBB' }, { cookie })).status, 404); // unknown
  assert.equal((await call('device/approve', {}, { cookie })).status, 404);
  // a CLI token cannot approve another device
  const tok = await newToken(authHub.db, (await asCookie('devref')).user.id, 'x');
  assert.equal((await call('device/approve', { user_code: a.user_code }, { token: tok })).status, 403);
  assert.deepEqual(await (await call('device/token', { code: a.code })).json(), { pending: true });
  // a user code approves one device once
  assert.equal((await call('device/approve', { user_code: a.user_code }, { cookie })).status, 200);
  const other = await asCookie('devref2');
  assert.equal((await call('device/approve', { user_code: a.user_code }, { cookie: other.cookie })).status, 404);
  // wrong or missing device codes get nothing
  for (const code of ['nope', '', undefined, a.user_code]) assert.equal((await call('device/token', { code })).status, 400);
  // the secret device code, not the short user code, is what collects the token
  assert.ok((await (await call('device/token', { code: a.code })).json()).token);
  // expired: refused by approve and by the poll, and the row goes
  const e = await mk('old');
  await authHub.db.run('UPDATE devices SET expires = ? WHERE user_code = ?', [Date.now() - 1, e.user_code]);
  assert.equal((await call('device/approve', { user_code: e.user_code }, { cookie })).status, 404);
  const gone = await call('device/token', { code: e.code });
  assert.equal(gone.status, 400);
  assert.deepEqual(await gone.json(), { error: 'expired' });
  assert.equal((await authHub.db.get('SELECT COUNT(*) AS n FROM devices WHERE user_code = ?', [e.user_code])).n, 0);
  // approved but expired before collection: no token is minted
  const f = await mk('late');
  await call('device/approve', { user_code: f.user_code }, { cookie });
  await authHub.db.run('UPDATE devices SET expires = ? WHERE user_code = ?', [Date.now() - 1, f.user_code]);
  const before = (await authHub.db.get('SELECT COUNT(*) AS n FROM tokens')).n;
  assert.equal((await call('device/token', { code: f.code })).status, 400);
  assert.equal((await authHub.db.get('SELECT COUNT(*) AS n FROM tokens')).n, before);
});

test('two polls racing for an approved device mint one token', async () => {
  const { cookie } = await asCookie('devrace');
  const d = await (await call('device', { label: 'r' })).json();
  await call('device/approve', { user_code: d.user_code }, { cookie });
  const before = (await authHub.db.get('SELECT COUNT(*) AS n FROM tokens')).n;
  const rs = await Promise.all([call('device/token', { code: d.code }), call('device/token', { code: d.code })]);
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 400]);
  assert.equal((await authHub.db.get('SELECT COUNT(*) AS n FROM tokens')).n, before + 1);
});

test('tokens: list, revoke, and a revoked token is 401', async () => {
  const { cookie } = await asCookie('tokman');
  const other = await asCookie('tokother');
  const d = await (await call('device', { label: 'box' })).json();
  await call('device/approve', { user_code: d.user_code }, { cookie });
  const got = await (await call('device/token', { code: d.code })).json();
  const theirs = await newToken(authHub.db, other.user.id, 'theirs');
  const theirId = (await authHub.db.get('SELECT id FROM tokens WHERE hash = ?', [hash(theirs)])).id;
  assert.equal((await call('tokens', {})).status, 401);
  const list = await (await call('tokens', {}, { cookie })).json();
  assert.deepEqual(list.tokens.map((t) => t.id), [got.id]);
  assert.deepEqual(Object.keys(list.tokens[0]).sort(), ['created', 'id', 'label', 'used']);
  assert.ok(!JSON.stringify(list).includes(got.token));
  // someone else's token id revokes nothing
  await call('tokens/revoke', { id: theirId }, { cookie });
  assert.equal((await call('me', {}, { token: theirs })).status, 200);
  assert.equal((await call('tokens/revoke', { id: got.id })).status, 401);
  assert.equal((await call('tokens/revoke', { id: got.id }, { cookie })).status, 200);
  assert.equal((await call('me', {}, { token: got.token })).status, 401);
  assert.deepEqual((await (await call('tokens', {}, { cookie })).json()).tokens, []);
  // `mesh logout` revokes its own token with that token
  const d2 = await (await call('device', { label: 'cli' })).json();
  await call('device/approve', { user_code: d2.user_code }, { cookie });
  const t2 = await (await call('device/token', { code: d2.code })).json();
  assert.equal((await call('tokens/revoke', { id: t2.id }, { token: t2.token })).status, 200);
  assert.equal((await call('me', {}, { token: t2.token })).status, 401);
});

test('CSRF: cookie-authenticated POSTs need a same-origin Origin header; bearer ones do not', async () => {
  const { cookie, user } = await asCookie('csrf');
  const d = await (await call('device', { label: 'c' })).json();
  const bad = ['https://evil.example', 'null', `${authUrl}.evil.example`, 'http://127.0.0.1:1', null];
  for (const origin of bad) {
    for (const [route, body] of [['device/approve', { user_code: d.user_code }], ['tokens', {}], ['tokens/revoke', { id: 'x' }], ['me', {}]]) {
      const r = await call(route, body, { cookie, origin });
      assert.equal(r.status, 403, `${route} with origin ${origin}`);
      assert.deepEqual(await r.json(), { error: 'cross-site request refused' });
    }
    const out = await fetch(`${authUrl}/auth/logout`, { method: 'POST', headers: { cookie, ...(origin ? { origin } : {}) } });
    assert.equal(out.status, 403);
  }
  // nothing happened: the device is still pending and the session still lives
  assert.deepEqual(await (await call('device/token', { code: d.code })).json(), { pending: true });
  assert.equal((await call('me', {}, { cookie })).status, 200);
  assert.equal((await call('device/approve', { user_code: d.user_code }, { cookie })).status, 200);
  // the CLI sends no Origin and still works with its token
  const tok = await newToken(authHub.db, user.id, 'cli');
  assert.equal((await call('me', {}, { token: tok, origin: null })).status, 200);
  assert.equal((await call('tokens', {}, { token: tok, origin: null })).status, 200);
  // logout with the right origin works
  const ok = await fetch(`${authUrl}/auth/logout`, { method: 'POST', headers: { cookie, origin: authUrl } });
  assert.equal(ok.status, 200);
});

test('rate limits: 201st /v1/device from one IP is 429, others are unaffected; window rolls over', async () => {
  const ip = fresh();
  for (let i = 0; i < 200; i++) assert.equal((await call('device', { label: 'x' }, { ip })).status, 200, `request ${i + 1}`);
  const r = await call('device', { label: 'x' }, { ip });
  assert.equal(r.status, 429);
  assert.ok((await r.json()).error);
  assert.equal((await call('device', { label: 'x' }, { ip: fresh() })).status, 200);
  // only the first x-forwarded-for entry counts: appending hops does not escape the limit
  const spoof = await fetch(`${authUrl}/v1/device`, { method: 'POST', headers: { 'x-forwarded-for': `${ip}, 1.2.3.${ipn}` }, body: '{}' });
  assert.equal(spoof.status, 429);
  // a later window starts clean
  await authHub.db.run('UPDATE ratelimit SET window = window - 1 WHERE key LIKE ?', [`%${ip}`]);
  assert.equal((await call('device', { label: 'x' }, { ip })).status, 200);
});

test('rate limits: 301st /auth request from one IP is 429 and polling the token is not limited', async () => {
  const ip = fresh();
  const hit = () => fetch(`${authUrl}/auth/github`, { redirect: 'manual', headers: { 'x-forwarded-for': ip } });
  for (let i = 0; i < 300; i++) assert.equal((await hit()).status, 302, `request ${i + 1}`);
  assert.equal((await hit()).status, 429);
  const cb = await fetch(`${authUrl}/auth/github/callback?code=c&state=s`, { redirect: 'manual', headers: { 'x-forwarded-for': ip } });
  assert.equal(cb.status, 429);
  const d = await (await call('device', {})).json();
  const poll = fresh();
  for (let i = 0; i < 30; i++) assert.equal((await call('device/token', { code: d.code }, { ip: poll })).status, 200);
});

test('rate limits: guessing user codes at /device/approve is limited per person, from any IP', async () => {
  const { cookie } = await asCookie('guesser');
  for (let i = 0; i < 30; i++) assert.equal((await call('device/approve', { user_code: 'BBBB-BBBB' }, { cookie })).status, 404);
  assert.equal((await call('device/approve', { user_code: 'BBBB-BBBB' }, { cookie })).status, 429);
});

test('device routes do not exist on a hub without providers', async () => {
  const h = createHub({ db: ':memory:', secret: 't' });
  const u = await serve(h);
  try {
    for (const r of ['device', 'device/token', 'device/approve', 'tokens', 'tokens/revoke']) {
      assert.equal((await fetch(`${u}/v1/${r}`, { method: 'POST' })).status, 404);
    }
  } finally { await stop(h); }
});

// ---- sign-in by a code sent to an email address
async function emailHub() {
  const mails = [];
  const h = createHub({ db: ':memory:', secret: 't', providers: { email: { send: async (to, subject, text) => { mails.push({ to, subject, text }); } } } });
  const base = await serve(h);
  await h.ready();
  const call = (route, body, cookie) => fetch(`${base}/auth/${route}`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin: base, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body),
  });
  const codeOf = (m) => /^(\d{6}) /.exec(m.subject)[1];
  const begin = async (email) => {
    const r = await call('email', { email });
    assert.equal(r.status, 200);
    return /mesh_email=[^;]+/.exec(r.headers.get('set-cookie'))[0];
  };
  return { h, base, mails, call, codeOf, begin };
}

test('email sign-in: a mailed code signs a new person in, once, and the page offers it', async () => {
  const { h, base, mails, call, codeOf, begin } = await emailHub();
  try {
    assert.match(await (await fetch(`${base}/login`)).text(), /\["email"\]/);
    const ticket = await begin(' Ada@Example.com ');
    assert.equal(mails.length, 1);
    assert.equal(mails[0].to, 'ada@example.com');
    const code = codeOf(mails[0]);
    assert.ok(mails[0].text.includes(code));
    // nothing in the database is the code itself
    assert.ok(!JSON.stringify(await h.db.all('SELECT * FROM email_codes')).includes(code));
    const done = await call('email/verify', { email: 'ada@example.com', code, next: '/device?code=BCDF-GHJK' }, ticket);
    assert.equal(done.status, 200);
    assert.equal((await done.json()).next, '/device?code=BCDF-GHJK');
    const session = /mesh_session=[^;]+/.exec(done.headers.get('set-cookie'))[0];
    const me = await (await fetch(`${base}/v1/me`, { method: 'POST', headers: { cookie: session, origin: base }, body: '{}' })).json();
    assert.equal(me.user.handle, 'ada');
    assert.equal(me.user.email, 'ada@example.com');
    // a code is spent by its use
    assert.equal((await call('email/verify', { email: 'ada@example.com', code }, ticket)).status, 400);
    // signing in again is the same person
    const t2 = await begin('ada@example.com');
    assert.equal((await call('email/verify', { email: 'ada@example.com', code: codeOf(mails[1]) }, t2)).status, 200);
    assert.equal((await h.db.all('SELECT id FROM users')).length, 1);
  } finally { await stop(h); }
});

test('email sign-in: links to the account whose provider verified the same address', async () => {
  const { h, mails, call, codeOf, begin } = await emailHub();
  try {
    const gh = await upsertUser(h.db, { provider: 'github', pid: 7, email: 'kaan@x.com', verified: true, name: 'Kaan', login: 'kaan' });
    const ticket = await begin('kaan@x.com');
    assert.equal((await call('email/verify', { email: 'kaan@x.com', code: codeOf(mails[0]) }, ticket)).status, 200);
    assert.deepEqual((await h.db.all('SELECT user FROM identities ORDER BY provider')).map((r) => r.user), [gh.id, gh.id]);
  } finally { await stop(h); }
});

test('email sign-in: wrong codes run out, another browser and another site are refused, bad addresses and floods too', async () => {
  const { h, base, mails, call, codeOf, begin } = await emailHub();
  try {
    assert.equal((await call('email', { email: 'not an address' })).status, 400);
    assert.equal(mails.length, 0);
    // a page on another site cannot start or finish a sign-in
    const foreign = await fetch(`${base}/auth/email`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example' }, body: JSON.stringify({ email: 'a@b.co' }) });
    assert.equal(foreign.status, 403);

    const ticket = await begin('grace@x.com');
    const code = codeOf(mails[0]);
    const wrong = code === '000000' ? '000001' : '000000';
    // the right code without the cookie of the browser that asked: refused, and not counted as a guess
    assert.equal((await call('email/verify', { email: 'grace@x.com', code })).status, 400);
    for (let i = 0; i < 5; i++) assert.equal((await call('email/verify', { email: 'grace@x.com', code: wrong }, ticket)).status, 400);
    // five wrong guesses spend the code: the right one no longer works
    assert.equal((await call('email/verify', { email: 'grace@x.com', code }, ticket)).status, 400);
    assert.equal((await h.db.all('SELECT id FROM users')).length, 0);

    // an expired code is refused
    const t2 = await begin('grace@x.com');
    await h.db.run('UPDATE email_codes SET expires = ? WHERE email = ?', [Date.now() - 1, 'grace@x.com']);
    assert.equal((await call('email/verify', { email: 'grace@x.com', code: codeOf(mails[1]) }, t2)).status, 400);

    // an address is mailed only so often in ten minutes, and only so often a day
    let last;
    for (let i = 0; i < 6; i++) last = await call('email', { email: 'grace@x.com' });
    assert.equal(last.status, 429);
    await h.db.run('DELETE FROM ratelimit');
    await h.db.run('UPDATE email_codes SET sent = 12 WHERE email = ?', ['grace@x.com']);
    const n = mails.length;
    assert.equal((await call('email', { email: 'grace@x.com' })).status, 429);
    assert.equal(mails.length, n);
  } finally { await stop(h); }
});

test('email sign-in: off without a mail key, and a key without a sender is a misconfiguration', async () => {
  assert.throws(() => providersFromEnv({ RESEND_API_KEY: 'k' }), /MAIL_FROM/);
  assert.equal(providersFromEnv({ RESEND_API_KEY: 'k', MAIL_FROM: 'Mesh <a@b.co>' }).email.from, 'Mesh <a@b.co>');
  const both = { RESEND_API_KEY: 'k', MAIL_FROM: 'a@b.co', GOOGLE_CLIENT_ID: 'g', GOOGLE_CLIENT_SECRET: 's' };
  assert.deepEqual(Object.keys(providersFromEnv(both)).sort(), ['email', 'google']);
  assert.deepEqual(Object.keys(providersFromEnv({ ...both, MESH_SIGNIN_OFF: ' Google ' })), ['email']);
  const r = await fetch(`${url}/auth/email`, { method: 'POST', headers: { 'content-type': 'application/json', origin: url }, body: '{"email":"a@b.co"}' });
  assert.equal(r.status, 404);
});
