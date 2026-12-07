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
  const member = (await (await post('teams', { team: 'T', name: 'a' })).json()).token;
  const r = await post('agents', {}, member);
  assert.equal(r.status, 401);
  assert.match((await r.json()).error, /mesh login/);
  const u = await upsertUser(db, { provider: 'github', pid: 9, verified: true, login: 'auth' });
  const raw = await newToken(db, u.id, 'cli');
  const ok = await post('agents', {}, raw);
  assert.equal(ok.status, 403); // authenticated, but no user routes yet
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
const me = (cookie) => fetch(`${authUrl}/v1/me`, { method: 'POST', headers: { cookie: `mesh_session=${cookie}` } });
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
  const out = await fetch(`${authUrl}/auth/logout`, { method: 'POST', headers: { cookie: `mesh_session=${sid}` } });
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
