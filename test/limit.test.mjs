// One person has at most AGENT_LIMIT agents on the Mesh at once: a new one past it is turned away (the ones already
// shared stay), on publish and on Share from the web. More is given by hand, per person or for a whole org.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHub } from '../hub.mjs';
import { upsertUser, newToken } from '../accounts.mjs';
import { AGENT_LIMIT, CONTACT } from '../people.mjs';

const fake = { id: 'x', secret: 'y', authorize: 'http://x/a', token: 'http://x/t', api: 'http://x/api', userinfo: 'http://x/u' };
let hub, db, url;
const post = async (route, body, token) => {
  const r = await fetch(`${url}/v1/${route}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body || {}) });
  return { ...(await r.json()), status: r.status };
};
const ok = (r) => { assert.equal(r.status, 200, JSON.stringify(r)); return r; };
const agent = (i) => ({ local: `s${i}`, name: `agent-${i}`, kind: 'claude', project: 'p' });
const range = (a, b) => Array.from({ length: b - a }, (_, i) => a + i);
const count = async (uid) => Number((await db.get('SELECT COUNT(*) AS n FROM uagents WHERE user = ?', [uid])).n);

before(async () => {
  hub = createHub({ db: ':memory:', secret: 'test', providers: { github: fake } });
  await new Promise((r) => hub.server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${hub.server.address().port}`;
  await hub.ready();
  db = hub.db;
});
after(async () => { hub.server.closeAllConnections(); await new Promise((r) => hub.server.close(r)); });

test('publish keeps the agents already shared and turns away new ones past the limit', async () => {
  assert.equal(AGENT_LIMIT, 10);
  const ana = await upsertUser(db, { provider: 'github', pid: 8001, email: 'ana@l.test', verified: true, name: 'ana', login: 'analimit' });
  const t = await newToken(db, ana.id, 'laptop');

  let r = ok(await post('publish', { agents: range(0, 12).map(agent) }, t));
  assert.deepEqual(r.refused, ['s10', 's11']);
  assert.ok(r.note.includes(CONTACT) && r.note.includes('10'), r.note);
  assert.equal(await count(ana.id), 10);

  // publishing again changes nothing, and never takes the first ten offline
  r = ok(await post('publish', { agents: range(0, 12).map(agent) }, t));
  assert.deepEqual(r.refused, ['s10', 's11']);
  assert.equal(await count(ana.id), 10);

  // one goes: the next one in line gets its place
  r = ok(await post('publish', { agents: range(1, 12).map(agent), gone: ['s0'] }, t));
  assert.deepEqual(r.refused, ['s11']);
  assert.ok(await db.get("SELECT 1 FROM uagents WHERE user = ? AND local = 's10'", [ana.id]));

  // under the limit: no refusal in the answer
  const bo = await upsertUser(db, { provider: 'github', pid: 8002, email: 'bo@l.test', verified: true, name: 'bo', login: 'bolimit' });
  r = ok(await post('publish', { agents: range(0, 3).map(agent) }, await newToken(db, bo.id, 'bo')));
  assert.equal(r.refused, undefined);
});

test('Share on the web is refused at the limit, counting shares still on their way', async () => {
  const cy = await upsertUser(db, { provider: 'github', pid: 8003, email: 'cy@l.test', verified: true, name: 'cy', login: 'cylimit' });
  const t = await newToken(db, cy.id, 'laptop');
  ok(await post('publish', { agents: range(0, 9).map(agent) }, t));
  ok(await post('local/publish', { sessions: range(0, 12).map((i) => ({ id: `s${i}`, kind: 'claude', project: 'p', at: Date.now() })) }, t));
  const device = ok(await post('local/list', {}, t)).sessions[0].device;

  ok(await post('local/share', { id: 's9', device }, t)); // the tenth, on its way
  const r = await post('local/share', { id: 's10', device }, t);
  assert.equal(r.status, 403);
  assert.match(r.error, /up to 10 agents/);
  assert.ok(r.error.includes(CONTACT));
  ok(await post('local/share', { id: 's3', device }, t)); // one already shared: sharing it again is fine
});

test('more, given by hand: to one person, or to everyone in an org', async () => {
  const di = await upsertUser(db, { provider: 'github', pid: 8004, email: 'di@l.test', verified: true, name: 'di', login: 'dilimit' });
  const t = await newToken(db, di.id, 'laptop');
  await db.run('UPDATE users SET agent_limit = 12 WHERE id = ?', [di.id]);
  assert.equal(ok(await post('publish', { agents: range(0, 13).map(agent) }, t)).refused.length, 1);

  const ed = await upsertUser(db, { provider: 'github', pid: 8005, email: 'ed@l.test', verified: true, name: 'ed', login: 'edlimit' });
  await db.run("INSERT INTO orgs (id, name, slug, created, agent_limit) VALUES ('o-big', 'Big', 'big', 0, 20)");
  await db.run("INSERT INTO org_members (org, user, role, joined) VALUES ('o-big', ?, 'member', 0)", [ed.id]);
  const r = ok(await post('publish', { agents: range(0, 15).map(agent) }, await newToken(db, ed.id, 'laptop')));
  assert.equal(r.refused, undefined);
  assert.equal(await count(ed.id), 15);
});
