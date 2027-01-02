// The console is one page with its script inline: make sure that script parses, and the page and state load.
// The hub's web pages (sign in, device, dashboard, invites) are built from web/ (React) into site/: they redirect when
// signed out, have no inline script, and their /assets files exist and are served.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHub } from '../hub.mjs';
import { startFake } from './fake-oauth.mjs';
import { upsertUser, newSession, newToken } from '../accounts.mjs';

process.env.MESH_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'mesh-ui-'));
const { serve } = await import('../ui.mjs');
const SITE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'site');

const scripts = (html) => [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
// a built page: every script is a file under /assets or a JSON data block, and every /assets file it names exists
const built = (html) => {
  const tags = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
  for (const [, attrs, body] of tags) {
    if (/type="application\/json"/.test(attrs)) continue;
    assert.match(attrs, /\bsrc="\/assets\/[^"]+\.js"/, `script is a file: ${attrs}`);
    assert.equal(body.trim(), '', 'no inline code');
  }
  const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
  assert.ok(assets.some((a) => a.endsWith('.js')), 'loads its script');
  for (const a of assets) assert.ok(fs.existsSync(path.join(SITE, a)), `${a} exists`);
  return assets;
};

test('the console page loads and its script parses', async () => {
  const server = await serve(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const html = await (await fetch(base)).text();
    const js = /<script>([\s\S]*)<\/script>/.exec(html)[1];
    assert.doesNotThrow(() => new Function(js));
    const state = await (await fetch(`${base}/api/state`)).json();
    assert.equal(state.me, null, 'not on a team yet');
    const refused = await fetch(`${base}/api/off`, { method: 'POST', body: '{}' });
    assert.equal(refused.status, 403, 'changes need the console header');
  } finally { server.close(); }
});

async function accountsHub(providers) {
  const hub = createHub({ db: ':memory:', secret: 'test', providers });
  await new Promise((r) => hub.server.listen(0, '127.0.0.1', r));
  await hub.ready();
  const url = `http://127.0.0.1:${hub.server.address().port}`;
  const close = async () => { hub.server.closeAllConnections(); await new Promise((r) => hub.server.close(r)); };
  return { hub, url, close };
}

test('web pages: signed out they send you to sign in, signed in they load, and their scripts parse', async () => {
  const idp = await startFake({});
  const { hub, url, close } = await accountsHub({ github: idp.providers.github }); // only GitHub configured
  try {
    const get = (p, cookie) => fetch(url + p, { redirect: 'manual', headers: cookie ? { cookie } : {} });
    assert.equal((await get('/app')).status, 302);
    assert.equal((await get('/app')).headers.get('location'), '/login?next=%2Fapp');
    assert.equal((await get('/device')).headers.get('location'), '/login?next=%2Fdevice');
    assert.equal((await get('/invite/i_abc.sig')).headers.get('location'), '/login?next=%2Finvite%2Fi_abc.sig');
    assert.equal((await get('/app?invite=i_abc.sig')).headers.get('location'), '/login?next=%2Fapp%3Finvite%3Di_abc.sig');

    const login = await get('/login?next=%2Fapp');
    assert.equal(login.status, 200);
    const page = await login.text();
    assert.match(page, /<script type="application\/json" id="mesh-providers">\["github"\]<\/script>/, 'the configured provider is offered');
    assert.doesNotMatch(page, /"google"/, 'a provider the hub lacks is not');
    assert.doesNotMatch(page, /__PROVIDERS__/, 'the placeholder is filled');
    assert.match(login.headers.get('cache-control'), /no-store/);
    const lcsp = login.headers.get('content-security-policy');
    assert.match(lcsp, /script-src 'self'/);
    assert.doesNotMatch(lcsp, /script-src[^;]*unsafe-inline/, 'no inline scripts on the built pages');
    assert.match(lcsp, /frame-ancestors 'none'/);
    assert.match(lcsp, /base-uri 'self'/);
    assert.match(lcsp, /object-src 'none'/);
    for (const a of built(page)) {
      const r = await get(a);
      assert.equal(r.status, 200, a);
      assert.match(r.headers.get('content-type'), a.endsWith('.js') ? /text\/javascript/ : /text\/css/, a);
      assert.match(r.headers.get('cache-control'), /immutable/, a);
      await r.arrayBuffer();
    }
    for (const bad of ['/assets/nope.js', '/assets/../hub.mjs', '/assets/%2e%2e/hub.mjs']) assert.equal((await get(bad)).status, 404, bad);

    const u = await upsertUser(hub.db, { provider: 'github', pid: 'web-1', verified: true, login: 'webby', email: 'webby@web.test' });
    const cookie = `mesh_session=${await newSession(hub.db, u.id)}`;
    for (const p of ['/app', '/device', '/invite/i_abc.sig', '/app?invite=i_abc.sig']) {
      const r = await get(p, cookie);
      assert.equal(r.status, 200, p);
      assert.match(r.headers.get('content-type'), /text\/html/);
      const html = await r.text();
      // every signed-in page is built from web/: scripts are /assets files, and the CSP allows no inline script
      built(html);
      const pcsp = r.headers.get('content-security-policy');
      assert.match(pcsp, /script-src 'self'/, p);
      assert.doesNotMatch(pcsp, /script-src[^;]*unsafe-inline/, `${p} has no inline script`);
      assert.match(pcsp, /frame-ancestors 'none'/, p);
      assert.match(r.headers.get('cache-control'), /no-store/, p);
    }
    // signed in already: the sign-in page moves on to where you were going
    const again = await get('/login?next=%2Fdevice', cookie);
    assert.equal(again.status, 302);
    assert.equal(again.headers.get('location'), '/device');
    for (const loop of ['/login', '/login?next=%2Fapp', '/login/']) assert.equal((await get(`/login?next=${encodeURIComponent(loop)}`, cookie)).headers.get('location'), '/app', `next=${loop} does not loop`);
    const csp = (await get('/app', cookie)).headers.get('content-security-policy');
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /img-src 'self' https: data:/);
    // the dashboard's own script reads invitations from /invite/<id> and ?invite=, survives a malformed path, and calls the API
    const app = fs.readFileSync(path.join(SITE, 'app.html'), 'utf8');
    const entry = /src="\/(assets\/app-[^"]+\.js)"/.exec(app)[1];
    const code = fs.readFileSync(path.join(SITE, entry), 'utf8');
    assert.match(code, /decodeURIComponent/, 'a malformed invite path does not break the page');
    for (const route of ['invite/accept', 'trust/list', 'teams/list', 'tokens/revoke', 'org/domain/verify', 'respond']) assert.ok(code.includes(route), `the dashboard calls ${route}`);
    assert.doesNotMatch(code, /dangerouslySetInnerHTML/, 'no raw HTML from data');
  } finally { await close(); await idp.close(); }
});

test('web pages: no em dash anywhere in the pages', () => {
  const files = ['login.html', 'device.html', 'app.html', 'app.css', ...fs.readdirSync(path.join(SITE, 'assets')).map((f) => `assets/${f}`)];
  for (const f of files) assert.ok(!fs.readFileSync(path.join(SITE, f), 'utf8').includes('\u2014'), f);
});

test('web pages: a hub without sign-in providers sends them to the landing install line', async () => {
  const { url, close } = await accountsHub({});
  try {
    for (const p of ['/app', '/login', '/device', '/invite/x']) {
      const r = await fetch(url + p, { redirect: 'manual' });
      assert.equal(r.status, 302, p);
      assert.equal(r.headers.get('location'), '/#signup', p);
    }
  } finally { await close(); }
});

test('dev providers: the fake provider signs a chosen person in through the real redirect flow', async () => {
  const idp = await startFake({});
  const { url, close } = await accountsHub(idp.providers);
  try {
    const begin = await fetch(`${url}/auth/github?next=%2Fapp`, { redirect: 'manual' });
    const oauth = /mesh_oauth=[^;]+/.exec(begin.headers.get('set-cookie'))[0];
    const authorize = new URL(begin.headers.get('location'));
    // the fake's authorize page lists people to sign in as
    const pick = await (await fetch(authorize)).text();
    assert.match(pick, /ada/);
    authorize.searchParams.set('as', 'ada');
    const back = await fetch(authorize, { redirect: 'manual' });
    assert.equal(back.status, 302);
    const callback = back.headers.get('location');
    assert.ok(callback.startsWith(`${url}/auth/github/callback?`), callback);
    const done = await fetch(callback, { redirect: 'manual', headers: { cookie: oauth } });
    assert.equal(done.status, 302);
    assert.equal(done.headers.get('location'), '/app');
    const session = /mesh_session=[^;]+/.exec(done.headers.get('set-cookie'))[0];
    const me = await (await fetch(`${url}/v1/me`, { method: 'POST', headers: { cookie: session, origin: url }, body: '{}' })).json();
    assert.equal(me.user.handle, 'ada');
  } finally { await close(); await idp.close(); }
});

test('console in accounts mode: standing access is set per team', async () => {
  const idp = await startFake({});
  const { hub, url, close } = await accountsHub(idp.providers);
  const server = await serve(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const u = await upsertUser(hub.db, { provider: 'github', pid: 'con-1', verified: true, login: 'cora', email: 'cora@con.test' });
    const token = await newToken(hub.db, u.id, 'test');
    const v1 = async (route, body) => (await fetch(`${url}/v1/${route}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
    await v1('org/create', { name: 'Con' });
    const team = (await v1('teams/list', {})).teams[0];
    fs.writeFileSync(path.join(process.env.MESH_HOME, 'config.json'), JSON.stringify({ hub: url, token, user: { id: u.id, handle: 'cora', name: 'cora' } }));
    const act = (name, body) => fetch(`${base}/api/${name}`, { method: 'POST', headers: { 'x-mesh-ui': '1' }, body: JSON.stringify(body) }).then((r) => r.json());
    const set = await act('open', { level: 'ask', team: team.id });
    assert.ok(!set.error, set.error);
    const state = await (await fetch(`${base}/api/state`)).json();
    assert.equal(state.me.handle, 'cora');
    assert.deepEqual(state.openTeams.find((t) => t.id === team.id)?.level, 'ask');
    assert.equal((await v1('open', { team: team.id })).level, 'ask');
  } finally {
    server.close();
    fs.rmSync(path.join(process.env.MESH_HOME, 'config.json'), { force: true });
    await close(); await idp.close();
  }
});

test('landing: sign in and sign up lead to /login, no "no accounts" copy, no em dash, built as static HTML', () => {
  const idx = fs.readFileSync(path.join(SITE, 'index.html'), 'utf8');
  // built from web/ like the other pages: no inline script; JSON-LD is data, not code
  const tags = [...idx.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
  for (const [, attrs, body] of tags) {
    if (/type="application\/ld\+json"/.test(attrs)) { assert.doesNotThrow(() => JSON.parse(body)); continue; }
    assert.match(attrs, /\bsrc="\/assets\/[^"]+\.js"/, `script is a file: ${attrs}`);
    assert.equal(body.trim(), '', 'no inline code');
  }
  for (const a of [...idx.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1])) assert.ok(fs.existsSync(path.join(SITE, a)), `${a} exists`);
  // static HTML: the copy is in the page, so it reads without JavaScript
  assert.match(idx, /<h1[^>]*>Orchestrate context between all your agents\.<\/h1>/);
  for (const t of ['Is Kaan already working on this?', 'You have access', 'Works with the agents you already use', 'Access that expires', 'Per person, per agent', 'Secrets stay out', 'Ask the session, not the person.']) assert.ok(idx.includes(t), t);
  assert.doesNotMatch(idx, /\bTEE\b|enclave|encrypt/i, 'claims only what Mesh does');
  assert.doesNotMatch(idx, /Gemini/);
  assert.match(idx, /<title>Mesh: orchestrate context between all your agents\.<\/title>/);
  assert.match(idx, /<meta property="og:title" content="Orchestrate context between all your agents\.">/);
  assert.match(idx, /<a [^>]*href="\/login"[^>]*>Sign in<\/a>/, 'nav Sign in');
  assert.match(idx, /<a [^>]*href="\/login"[^>]*>Sign up<\/a>/, 'hero Sign up');
  assert.match(idx, /mesh login/, 'get started has mesh login');
  assert.match(idx, /curl -fsSL __HUB__\/install\.sh \| sh/, 'the install line keeps the placeholder for the hub');
  assert.doesNotMatch(idx, /no accounts/i);
  assert.doesNotMatch(idx, /Do I need an account\?/);
  assert.match(fs.readFileSync(path.join(SITE, 'install.sh'), 'utf8'), /mesh login|\$BIN login/);
  for (const f of fs.readdirSync(SITE)) {
    if (!/\.(html|css|sh|svg)$/.test(f)) continue;
    assert.ok(!fs.readFileSync(path.join(SITE, f), 'utf8').includes('\u2014'), `${f} has an em dash`);
  }
});

test('landing: the hub fills in its own address and serves the page under a strict CSP', async () => {
  const { url, close } = await accountsHub({});
  try {
    for (const p of ['/', '/join']) {
      const res = await fetch(url + p, { headers: { accept: 'text/html' } });
      assert.equal(res.status, 200, p);
      const html = await res.text();
      assert.ok(!html.includes('__HUB__'), `${p}: every placeholder filled`);
      assert.ok(html.includes(`curl -fsSL ${url}/install.sh | sh`), `${p}: install line names this hub`);
      assert.ok(html.includes(`<link rel="canonical" href="${url}/">`));
      assert.ok(html.includes(`<meta name="mesh-hub" content="${url}">`), 'the script reads the hub from here, matching the prerendered text');
      const csp = res.headers.get('content-security-policy');
      assert.match(csp, /script-src 'self'/);
      assert.doesNotMatch(csp, /unsafe-inline'[^;]*;?\s*$|script-src[^;]*unsafe-inline/);
      assert.match(csp, /frame-ancestors 'none'/);
    }
    const asset = /src="(\/assets\/index-[^"]+\.js)"/.exec(await (await fetch(url + '/', { headers: { accept: 'text/html' } })).text())[1];
    assert.equal((await fetch(url + asset)).status, 200);
  } finally { await close(); }
});

test('installer: no GNU-only grep alternation', () => {
  assert.doesNotMatch(fs.readFileSync(path.join(SITE, 'install.sh'), 'utf8'), /grep -q '[^']*\\\(|\\\|/);
});
