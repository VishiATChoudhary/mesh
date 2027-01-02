// Fixes from the whole-branch review: the installer's file list, team ids in shares, no email-to-handle oracle,
// identity refresh, device confirmation, per-person limits, and cleanup when a machine signs out.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createHub, CLIENT_FILES } from '../hub.mjs';
import { ACCOUNTS_SCHEMA, upsertUser, newToken, newSession, hash } from '../accounts.mjs';
import { PEOPLE_SCHEMA } from '../people.mjs';

const fake = { id: 'x', secret: 'y', authorize: 'http://x/a', token: 'http://x/t', api: 'http://x/api', userinfo: 'http://x/u' };
const ROOT = new URL('..', import.meta.url);
let hub, db, url;
let ipn = 0;
const call = async (route, body, { token, cookie, origin, ip } = {}) => {
  const r = await fetch(`${url}/v1/${route}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip || `10.7.${Math.floor(++ipn / 250)}.${ipn % 250}`,
      ...(token ? { authorization: `Bearer ${token}` } : {}), ...(cookie ? { cookie, origin: origin === undefined ? url : origin } : {}) },
    body: JSON.stringify(body || {}),
  });
  const json = await r.json().catch(() => ({}));
  return { ...json, status: r.status, json };
};
const ok = (r) => { assert.equal(r.status, 200, JSON.stringify(r)); return r; };
let n = 9000;
async function person(login, email = `${login}@${login}.test`) {
  const user = await upsertUser(db, { provider: 'github', pid: ++n, email, verified: true, name: login, login });
  return { user, handle: user.handle, token: await newToken(db, user.id, 'test'), cookie: `mesh_session=${await newSession(db, user.id)}` };
}
const serve = async (h) => { await new Promise((r) => h.server.listen(0, '127.0.0.1', r)); return `http://127.0.0.1:${h.server.address().port}`; };
const stop = async (h) => { h.server.closeAllConnections(); await new Promise((r) => h.server.close(r)); };

before(async () => {
  hub = createHub({ db: ':memory:', secret: 'test', providers: { github: fake } });
  url = await serve(hub);
  await hub.ready();
  db = hub.db;
});
after(() => stop(hub));

test('1: install.sh downloads exactly CLIENT_FILES, and every module the client loads is among them', () => {
  const sh = fs.readFileSync(new URL('site/install.sh', ROOT), 'utf8');
  const files = /^FILES="([^"]*)"/m.exec(sh)[1].split(/\s+/).filter(Boolean);
  assert.deepEqual([...files].sort(), [...CLIENT_FILES].sort());
  const seen = new Set(), todo = ['cli.mjs', 'hub.mjs'];
  while (todo.length) {
    const f = todo.pop();
    if (seen.has(f)) continue;
    seen.add(f);
    const src = fs.readFileSync(new URL(f, ROOT), 'utf8');
    for (const m of src.matchAll(/(?:from\s+|import\()\s*'\.\/([^']+)'/g)) if (!m[1].startsWith('test/')) todo.push(m[1]);
  }
  for (const f of seen) {
    if (f === 'blog.mjs') continue; // optional on installed clients: hub.mjs loads it only when the file is present
    assert.ok(CLIENT_FILES.includes(f), `${f} is loaded by the client but not installed`);
  }
});

test('team ids: agents and members carry teamIds next to the names, so two "everyone" teams are told apart', async () => {
  const ana = await person('ti-ana'), kaan = await person('ti-kaan');
  const o1 = ok(await call('org/create', { name: 'Ti One' }, { token: ana.token })).org;
  ok(await call('org/create', { name: 'Ti Two' }, { token: ana.token }));
  const inv = ok(await call('org/invite', { org: o1.id }, { token: ana.token })).invite;
  ok(await call('invite/accept', { id: inv.id }, { token: kaan.token }));
  const ev1 = ok(await call('teams/list', {}, { token: kaan.token })).teams.find((t) => t.everyone).id;
  ok(await call('publish', { agents: [{ local: 'a1', name: 'api', summary: 's' }] }, { token: ana.token }));
  const seen = ok(await call('agents', {}, { token: kaan.token })).agents.find((a) => a.name === 'api');
  assert.deepEqual(seen.teams, ['everyone'], 'names stay for the CLI');
  assert.deepEqual(seen.teamIds, [ev1], 'only the everyone team they share, by id');
  const own = ok(await call('agents', {}, { token: ana.token })).agents.find((a) => a.name === 'api');
  assert.equal(own.teamIds.length, 2, 'the owner sees both everyone teams, by id');
  assert.deepEqual(own.teams, ['everyone', 'everyone']);
  const m = ok(await call('members', {}, { token: kaan.token })).members;
  assert.deepEqual(m.find((x) => x.handle === ana.handle).teamIds, [ev1]);
  assert.equal(m.find((x) => x.you).teamIds.length, 1);
});

test('2 + 10: publish keeps working after leaving a team or a second team of the same name; malformed teams is 400', async () => {
  const ana = await person('fx-ana'), kaan = await person('fx-kaan');
  const o1 = ok(await call('org/create', { name: 'Fx One' }, { token: ana.token })).org;
  const o2 = ok(await call('org/create', { name: 'Fx Two' }, { token: ana.token })).org;
  const A = ok(await call('team/create', { org: o1.id, name: 'Ops' }, { token: ana.token })).team;
  const inv = ok(await call('org/invite', { org: o1.id, team: A.id }, { token: ana.token })).invite;
  ok(await call('invite/accept', { id: inv.id }, { token: kaan.token }));
  const agent = (teams) => ({ agents: [{ local: 's1', name: 'ops', summary: 's', ...(teams !== undefined ? { teams } : {}) }] });
  ok(await call('publish', agent([A.id]), { token: kaan.token }));
  assert.deepEqual(ok(await call('agents', {}, { token: kaan.token })).agents[0].teams, ['Ops']);
  // a second org with a team of the same name: a stored name is now ambiguous, the id is not
  const inv2 = ok(await call('org/invite', { org: o2.id }, { token: ana.token })).invite;
  ok(await call('invite/accept', { id: inv2.id }, { token: kaan.token }));
  ok(await call('team/create', { org: o2.id, name: 'Ops' }, { token: kaan.token }));
  ok(await call('publish', agent([A.id]), { token: kaan.token }));
  assert.deepEqual(ok(await call('agents', {}, { token: kaan.token })).agents[0].teams, ['Ops']);
  ok(await call('publish', agent(['Ops']), { token: kaan.token })); // ambiguous name: dropped, not an error
  // leaving the team: publish still succeeds, and the agent is visible on no team rather than on all
  ok(await call('publish', agent([A.id]), { token: kaan.token }));
  ok(await call('leave', { team: A.id }, { token: kaan.token }));
  ok(await call('publish', agent([A.id]), { token: kaan.token }));
  assert.equal(JSON.parse((await db.get('SELECT teams FROM uagents WHERE id = ?', [`${kaan.user.id}:s1`])).teams).length, 0);
  assert.deepEqual(ok(await call('agents', {}, { token: ana.token })).agents.filter((a) => a.owner === kaan.handle), []);
  ok(await call('publish', agent(['Nope']), { token: kaan.token }));
  // a malformed request is still refused; null or absent means every team
  for (const teams of ['Ops', 5, { a: 1 }]) assert.equal((await call('publish', agent(teams), { token: kaan.token })).status, 400);
  ok(await call('publish', agent(null), { token: kaan.token }));
  ok(await call('publish', agent(undefined), { token: kaan.token }));
});

test('3: trust by email never reveals whose address it is', async () => {
  const jo = await person('fx-jo'), lou = await person('fx-lou', 'lou@fxlou.test');
  const asked = ok(await call('trust/request', { to: 'LOU@fxlou.test' }, { token: jo.token }));
  assert.equal(asked.state, 'pending');
  const out = ok(await call('trust/list', {}, { token: jo.token })).outgoing;
  assert.deepEqual(out.map((o) => o.to), ['lou@fxlou.test']);
  assert.ok(!JSON.stringify(out).includes(lou.handle));
  const inc = ok(await call('trust/list', {}, { token: lou.token })).incoming;
  assert.equal(inc.length, 1);
  ok(await call('trust/accept', { id: inc[0].id }, { token: lou.token }));
  assert.deepEqual(ok(await call('trust/list', {}, { token: jo.token })).trusted.map((t) => t.handle), [lou.handle]);
  // asking an address of someone who already trusts you, or who asked you first, answers the same as a stranger's
  assert.equal(ok(await call('trust/request', { to: 'lou@fxlou.test' }, { token: jo.token })).state, 'pending');
  const kim = await person('fx-kim', 'kim@fxkim.test');
  ok(await call('trust/request', { to: `@${jo.handle}` }, { token: kim.token }));
  assert.equal(ok(await call('trust/request', { to: 'kim@fxkim.test' }, { token: jo.token })).state, 'pending');
  assert.equal(ok(await call('trust/list', {}, { token: jo.token })).trusted.filter((t) => t.handle === lou.handle).length, 1);
});

test('4: signing in again refreshes the identity email and verified flag, never relinking it', async () => {
  const first = await upsertUser(db, { provider: 'google', pid: 'fx-g1', email: 'old@fx4.test', verified: false, name: 'G' });
  const again = await upsertUser(db, { provider: 'google', pid: 'fx-g1', email: 'New@fx4.test', verified: true, name: 'G' });
  assert.equal(again.id, first.id);
  assert.deepEqual({ ...(await db.get("SELECT email, verified, user FROM identities WHERE provider = 'google' AND pid = 'fx-g1'")) }, { email: 'new@fx4.test', verified: 1, user: first.id });
  const other = await upsertUser(db, { provider: 'github', pid: 'fx-o1', email: 'new@fx4.test', verified: true, login: 'fxo' });
  assert.equal(other.id, first.id); // a new identity links by the now-verified address
  const third = await upsertUser(db, { provider: 'google', pid: 'fx-g2', email: 'x@fx4.test', verified: true, name: 'H' });
  await upsertUser(db, { provider: 'google', pid: 'fx-g2', email: 'new@fx4.test', verified: true, name: 'H' });
  assert.equal((await db.get("SELECT user FROM identities WHERE provider = 'google' AND pid = 'fx-g2'")).user, third.id);
});

test('5: device/check shows the label and age to the signed-in browser only', async () => {
  const p = await person('fx-dev');
  const d = ok(await call('device', { label: 'build box' }));
  const c = ok(await call('device/check', { user_code: d.user_code.toLowerCase() }, { cookie: p.cookie }));
  assert.equal(c.label, 'build box');
  assert.ok(Number.isInteger(c.age_s) && c.age_s >= 0 && c.age_s < 60);
  assert.equal((await call('device/check', { user_code: d.user_code })).status, 401);
  assert.equal((await call('device/check', { user_code: d.user_code }, { token: p.token })).status, 403);
  assert.equal((await call('device/check', { user_code: d.user_code }, { cookie: p.cookie, origin: 'https://evil.example' })).status, 403);
  assert.equal((await call('device/check', { user_code: 'BBBB-BBBB' }, { cookie: p.cookie })).status, 404);
  ok(await call('device/approve', { user_code: d.user_code }, { cookie: p.cookie }));
  assert.equal((await call('device/check', { user_code: d.user_code }, { cookie: p.cookie })).status, 404); // already used
  // the page (built from web/) asks device/check before it offers to connect
  const page = fs.readFileSync(new URL('site/device.html', ROOT), 'utf8');
  const entry = /<script type="module"[^>]*src="\/(assets\/[^"]+\.js)"/.exec(page)[1];
  assert.match(fs.readFileSync(new URL(`site/${entry}`, ROOT), 'utf8'), /device\/check/);
});

test('6: guessing codes is limited per person across addresses; device and sign-in allow more per address', async () => {
  const p = await person('fx-guess'), q = await person('fx-other');
  for (let i = 0; i < 30; i++) assert.equal((await call(i % 2 ? 'device/check' : 'device/approve', { user_code: 'BBBB-BBBB' }, { cookie: p.cookie })).status, 404, `guess ${i + 1}`);
  assert.equal((await call('device/approve', { user_code: 'BBBB-BBBB' }, { cookie: p.cookie })).status, 429);
  assert.equal((await call('device/check', { user_code: 'BBBB-BBBB' }, { cookie: p.cookie })).status, 429);
  assert.equal((await call('device/approve', { user_code: 'BBBB-BBBB' }, { cookie: q.cookie })).status, 404);
  // unauthenticated approvals do not use up anyone's allowance
  const ip = '10.99.0.1';
  for (let i = 0; i < 40; i++) assert.equal((await call('device/approve', { user_code: 'BBBB-BBBB' }, { ip })).status, 401);
  assert.equal((await call('device/approve', { user_code: 'BBBB-BBBB' }, { cookie: q.cookie, ip })).status, 404);
  const dip = '10.99.0.2';
  for (let i = 0; i < 200; i++) assert.equal((await call('device', { label: 'x' }, { ip: dip })).status, 200, `device ${i + 1}`);
  assert.equal((await call('device', { label: 'x' }, { ip: dip })).status, 429);
});

test('7 + 11: identities.login is in CREATE TABLE; an old uagents table gains device', async () => {
  const mem = new DatabaseSync(':memory:');
  mem.exec(ACCOUNTS_SCHEMA);
  mem.prepare('INSERT INTO identities (provider, pid, user, login) VALUES (?, ?, ?, ?)').run('github', '1', 'u', 'x');
  assert.match(PEOPLE_SCHEMA, /device TEXT/);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mesh-fx-')), 'old.db');
  const old = new DatabaseSync(file);
  old.exec('CREATE TABLE uagents (id TEXT PRIMARY KEY, user TEXT, local TEXT, name TEXT, kind TEXT, project TEXT, summary TEXT, digest TEXT, updated INTEGER, teams TEXT)');
  old.close();
  const h = createHub({ db: file, secret: 'test', providers: { github: fake } });
  await h.ready();
  try {
    assert.ok((await h.db.all('PRAGMA table_info(uagents)')).some((c) => c.name === 'device'));
  } finally { h.db.close(); }
});

test('8: a failing auto-join never loses the minted token', async () => {
  const h = createHub({ db: ':memory:', secret: 'test', providers: { github: fake } });
  const u = await serve(h);
  await h.ready();
  try {
    const usr = await upsertUser(h.db, { provider: 'github', pid: 'fx8', email: 'fx8@fx8.test', verified: true, login: 'fx8' });
    const cookie = `mesh_session=${await newSession(h.db, usr.id)}`;
    const post = (route, body, headers = {}) => fetch(`${u}/v1/${route}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
    const d = await (await post('device', { label: 'l' })).json();
    assert.equal((await post('device/approve', { user_code: d.user_code }, { cookie, origin: u })).status, 200);
    await h.db.run('DROP TABLE trust'); // auto-join now throws
    const r = await post('device/token', { code: d.code });
    assert.equal(r.status, 200);
    assert.match((await r.json()).token, /^mt_/);
  } finally { await stop(h); }
});

test('9: leaving an organization drops team admin', async () => {
  const own = await person('fx-own'), adm = await person('fx-adm');
  const org = ok(await call('org/create', { name: 'Fx Nine' }, { token: own.token })).org;
  const T = ok(await call('team/create', { org: org.id, name: 'T9' }, { token: own.token })).team;
  const inv = ok(await call('org/invite', { org: org.id, team: T.id }, { token: own.token })).invite;
  ok(await call('invite/accept', { id: inv.id }, { token: adm.token }));
  await db.run('UPDATE members SET admin = 1 WHERE team = ? AND user = ?', [T.id, adm.user.id]);
  ok(await call('org/leave', { org: org.id }, { token: adm.token }));
  const rows = await db.all('SELECT admin, gone FROM members WHERE user = ? AND team IN (SELECT id FROM teams WHERE org = ?)', [adm.user.id, org.id]);
  assert.ok(rows.length && rows.every((r) => r.gone === 1 && r.admin === 0));
});

test('12: revoking a machine token removes its shared agents and fails their queued questions', async () => {
  const ana = await person('fx-rana'), kaan = await person('fx-rkaan');
  const t = ok(await call('trust/request', { to: `@${kaan.handle}` }, { token: ana.token }));
  ok(await call('trust/accept', { id: t.id }, { token: kaan.token }));
  const second = await newToken(db, kaan.user.id, 'second');
  const secondId = (await db.get('SELECT id FROM tokens WHERE hash = ?', [hash(second)])).id;
  ok(await call('publish', { agents: [{ local: 'gone1', name: 'gone', summary: 's' }] }, { token: second }));
  ok(await call('publish', { agents: [{ local: 'stay1', name: 'stay', summary: 's' }] }, { token: kaan.token }));
  ok(await call('grant', { to: `@${ana.handle}`, level: 'ask' }, { token: kaan.token }));
  const q = ok(await call('ask', { agent: `gone@${kaan.handle}`, question: 'still there?' }, { token: ana.token }));
  ok(await call('tokens/revoke', { id: secondId }, { cookie: kaan.cookie }));
  assert.deepEqual((await db.all('SELECT local FROM uagents WHERE user = ?', [kaan.user.id])).map((r) => r.local), ['stay1']);
  const r = ok(await call('result', { id: q.id }, { token: ana.token }));
  assert.equal(r.json.status, 'failed');
  assert.ok(r.error);
});

test('a session without a name is called by two telling words of its summary', async () => {
  const { twoWords } = await import('../cli.mjs');
  assert.equal(twoWords('Fixing the login redirect on mobile'), 'fixing-login');
  assert.equal(twoWords('Billing webhooks: retries and idempotency'), 'billing-webhooks');
  assert.equal(twoWords('the a of'), '');
  assert.equal(twoWords(undefined), '');
});
