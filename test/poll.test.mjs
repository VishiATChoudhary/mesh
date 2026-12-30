// On a serverless hub a worker's poll never waits: it brings the change number it last saw, and an unchanged one is
// answered at once with "quiet". A question, a grant or a Share click raises the number, so the next poll looks.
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
  hub = createHub({ db: ':memory:', secret: 'test', providers: { github: fake }, holdPolls: false });
  await new Promise((r) => hub.server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${hub.server.address().port}`;
  await hub.ready();
  db = hub.db;
});
after(async () => { hub.server.closeAllConnections(); await new Promise((r) => hub.server.close(r)); });

test('a quiet poll answers at once; a grant and a question raise the number and are picked up', async () => {
  const owner = await upsertUser(db, { provider: 'github', pid: 9101, email: 'own@p.test', verified: true, name: 'own', login: 'pollowner' });
  const asker = await upsertUser(db, { provider: 'github', pid: 9102, email: 'ask@p.test', verified: true, name: 'ask', login: 'pollasker' });
  const tOwner = await newToken(db, owner.id, 'laptop'), tAsker = await newToken(db, asker.id, 'laptop');
  ok(await post('publish', { agents: [{ local: 'r1', name: 'refunds', kind: 'claude', project: 'p' }] }, tOwner));

  // first poll looks; the next one with the same number is quiet and does not wait, even when asked to
  const first = ok(await post('poll', { since: -1, wait: 25_000 }, tOwner));
  assert.equal(first.changed, true);
  assert.equal(first.held, false);
  const t0 = Date.now();
  const quiet = ok(await post('poll', { since: first.v, wait: 25_000 }, tOwner));
  assert.equal(quiet.quiet, true);
  assert.ok(Date.now() - t0 < 2000, 'a quiet poll answers at once');

  // they trust each other; a grant raises the asker's number
  await db.run("INSERT INTO trust (id, a, b, status, created) VALUES ('tp1', ?, ?, 'accepted', ?)", [owner.id, asker.id, Date.now()]);
  const a0 = ok(await post('poll', { since: -1 }, tAsker));
  ok(await post('grant', { to: 'pollasker', agent: 'refunds', level: 'ask' }, tOwner));
  const a1 = ok(await post('poll', { since: a0.v }, tAsker));
  assert.equal(a1.changed, true);
  assert.ok(a1.v > a0.v);

  // a question raises the owner's number, and the poll hands it over
  ok(await post('ask', { agent: 'refunds@pollowner', question: 'how are refunds retried?' }, tAsker));
  const got = ok(await post('poll', { since: quiet.v }, tOwner));
  assert.equal(got.changed, true);
  assert.equal(got.asks.length, 1);
  assert.equal(got.asks[0].question, 'how are refunds retried?');

  // the answer raises the asker's number and comes back on their next poll
  ok(await post('answer', { id: got.asks[0].id, answer: 'with backoff' }, tOwner));
  const back = ok(await post('poll', { since: a1.v }, tAsker));
  assert.equal(back.answers[0]?.answer, 'with backoff');
  assert.equal(ok(await post('poll', { since: back.v }, tAsker)).quiet, true);
});

test('the poll is the heartbeat: a machine seen long ago comes back online, its agents too', async () => {
  const u = await upsertUser(db, { provider: 'github', pid: 9103, email: 'hb@p.test', verified: true, name: 'hb', login: 'pollbeat' });
  const t = await newToken(db, u.id, 'laptop');
  ok(await post('local/publish', { sessions: [] }, t));
  ok(await post('publish', { agents: [{ local: 'h1', name: 'beat', kind: 'claude', project: 'p' }] }, t));
  const old = Date.now() - 60 * 60_000;
  await db.run('UPDATE udevices SET seen = ? WHERE user = ?', [old, u.id]);
  await db.run('UPDATE uagents SET updated = ? WHERE user = ?', [old, u.id]);
  ok(await post('poll', { since: -1 }, t));
  assert.ok((await db.get('SELECT seen FROM udevices WHERE user = ?', [u.id])).seen > old);
  assert.ok((await db.get('SELECT updated FROM uagents WHERE user = ?', [u.id])).updated > old);
});

test('a worker from before change numbers is made to wait, so it cannot spin', async () => {
  const u = await upsertUser(db, { provider: 'github', pid: 9104, email: 'old@p.test', verified: true, name: 'old', login: 'pollold' });
  const t = await newToken(db, u.id, 'laptop');
  const t0 = Date.now();
  ok(await post('poll', { wait: 1500 }, t));
  assert.ok(Date.now() - t0 >= 1400, 'held for the wait it asked');
});
