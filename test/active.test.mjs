// Active agents: a machine lists its sessions for its owner (no titles unless turned on), the owner clicks Share on
// the web, and the machine collects that order once on its next beat.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHub } from '../hub.mjs';
import { upsertUser, newToken } from '../accounts.mjs';

const fake = { id: 'x', secret: 'y', authorize: 'http://x/a', token: 'http://x/t', api: 'http://x/api', userinfo: 'http://x/u' };
let hub, db, url;
const post = async (route, body, token) => {
  const r = await fetch(`${url}/v1/${route}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body || {}) });
  return { ...(await r.json()), status: r.status };
};
const ok = (r) => { assert.equal(r.status, 200, JSON.stringify(r)); return r; };

before(async () => {
  hub = createHub({ db: ':memory:', secret: 'test', providers: { github: fake } });
  await new Promise((r) => hub.server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${hub.server.address().port}`;
  await hub.ready();
  db = hub.db;
});
after(async () => { hub.server.closeAllConnections(); await new Promise((r) => hub.server.close(r)); });

test('list (no titles unless on), share from the web, order collected once, shared shows', async () => {
  const ana = await upsertUser(db, { provider: 'github', pid: 7001, email: 'ana@a.test', verified: true, name: 'ana', login: 'anaactive' });
  const eve = await upsertUser(db, { provider: 'github', pid: 7002, email: 'eve@e.test', verified: true, name: 'eve', login: 'eveactive' });
  const laptop = await newToken(db, ana.id, 'ana-laptop'), desk = await newToken(db, ana.id, 'ana-desk'), evil = await newToken(db, eve.id, 'eve');
  const S = (id, kind, extra = {}) => ({ id, kind, project: 'billing', at: Date.now() - 1000, title: 'Secret plans for refunds', ...extra });

  // titles off: the title never reaches the hub; kinds other than claude, codex, antigravity are left out
  ok(await post('local/publish', { sessions: [S('c1', 'claude'), S('x1', 'codex'), S('g1', 'antigravity'), S('cu', 'cursor')], titles: false }, laptop));
  let list = ok(await post('local/list', {}, laptop)).sessions;
  assert.deepEqual(list.map((s) => s.id).sort(), ['c1', 'g1', 'x1']);
  assert.ok(list.every((s) => s.title === null && s.deviceName === 'ana-laptop' && s.online && !s.shared && !s.sharing));
  assert.equal((await db.get("SELECT COUNT(*) AS n FROM ulocal WHERE title != ''")).n, 0);

  // titles on: they show; a second machine lists its own
  ok(await post('local/publish', { sessions: [S('d1', 'claude')], titles: true }, desk));
  list = ok(await post('local/list', {}, laptop)).sessions;
  assert.equal(list.find((s) => s.id === 'd1').title, 'Secret plans for refunds');
  assert.equal(list.length, 4);

  // someone else sees none of it and cannot share it
  assert.equal(ok(await post('local/list', {}, evil)).sessions.length, 0);
  const laptopId = list.find((s) => s.id === 'c1').device;
  assert.equal((await post('local/share', { id: 'c1', device: laptopId }, evil)).status, 404);

  // Share: waiting until the machine collects it, once
  ok(await post('local/share', { id: 'c1', device: laptopId, name: 'refund-hooks' }, laptop));
  assert.equal(ok(await post('local/list', {}, laptop)).sessions.find((s) => s.id === 'c1').sharing, true);
  const r = ok(await post('local/publish', { sessions: [S('c1', 'claude')] }, laptop));
  assert.deepEqual(r.orders, [{ local: 'c1', name: 'refund-hooks' }]);
  assert.deepEqual(ok(await post('local/publish', { sessions: [S('c1', 'claude')] }, laptop)).orders, []);

  // the machine shares it: the list says so
  ok(await post('publish', { agents: [{ local: 'c1', name: 'refund-hooks', kind: 'claude', project: 'billing' }] }, laptop));
  const c1 = ok(await post('local/list', {}, laptop)).sessions.find((s) => s.id === 'c1');
  assert.equal(c1.shared, true);
  assert.equal(c1.sharing, false);

  // a machine that went quiet takes no orders
  ok(await post('local/publish', { sessions: [S('c1', 'claude'), S('x1', 'codex')] }, laptop));
  await db.run('UPDATE udevices SET seen = ? WHERE device = ?', [Date.now() - 20 * 60_000, laptopId]);
  assert.equal((await post('local/share', { id: 'x1', device: laptopId }, laptop)).status, 409);
  assert.equal(ok(await post('local/list', {}, laptop)).sessions.find((s) => s.id === 'x1').online, false);
});
