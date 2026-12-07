// Accounts storage: identities link by verified email, sessions and tokens are stored hashed, and a hub
// without sign-in providers keeps working exactly as before.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHub, CLIENT_FILES } from '../hub.mjs';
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
