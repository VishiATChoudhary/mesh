// Access on a standalone hub: teammates see each other's agents by name only, and reach them through grants,
// requests or standing access. Revocation and removal apply on the very next request.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHub } from '../hub.mjs';

let hub, url;
const call = async (route, body = {}, token) => {
  const r = await fetch(`${url}/v1/${route}`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body),
  });
  const out = await r.json();
  if (!r.ok) throw Object.assign(new Error(out.error), { status: r.status });
  return out;
};
const fails = async (p, status) => { await assert.rejects(p, (e) => e.status === status); };

let alice, bob, carol;
before(async () => {
  hub = createHub({ db: ':memory:', secret: 'test' });
  await new Promise((r) => hub.server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${hub.server.address().port}`;
  const t = await call('teams', { team: 'Payments', name: 'alice' });
  alice = t.token;
  bob = (await call('join', { invite: t.invite, name: 'bob' })).token;
  carol = (await call('join', { invite: t.invite, name: 'carol' })).token;
  await call('publish', { agents: [{ local: 'sess-1', name: 'billing', kind: 'claude', summary: 'refunds', digest: 'chose Postgres' }] }, alice);
});
after(async () => { hub.server.closeAllConnections(); await new Promise((r) => hub.server.close(r)); });

test('teammates see names only until granted', async () => {
  const { agents } = await call('agents', {}, bob);
  assert.equal(agents.length, 1);
  assert.equal(agents[0].level, 'see');
  assert.equal(agents[0].summary, '');
  await fails(call('read', { agent: 'billing' }, bob), 403);
  await fails(call('ask', { agent: 'billing', question: 'why?' }, bob), 403);
});

test('another team sees nothing', async () => {
  const other = await call('teams', { team: 'Other', name: 'dan' });
  assert.equal((await call('agents', {}, other.token)).agents.length, 0);
  await fails(call('read', { agent: 'billing@alice' }, other.token), 404);
});

test('grant read, then ask, then revoke', async () => {
  const { grant } = await call('grant', { to: '@bob', agent: { id: 'sess-1', name: 'billing' }, level: 'read' }, alice);
  assert.equal(grant.to.handle, 'bob');
  assert.equal((await call('read', { agent: 'billing' }, bob)).digest, 'chose Postgres');
  await fails(call('ask', { agent: 'billing', question: 'why?' }, bob), 403);
  const again = await call('grant', { to: 'bob', agent: { id: 'sess-1', name: 'billing' }, level: 'ask' }, alice);
  assert.equal(again.grant.id, grant.id, 'a second grant to the same person updates the first');
  const ask = await call('ask', { agent: 'billing', question: 'why Postgres?' }, bob);
  const g = await call('grants', {}, alice);
  assert.equal(g.given.length, 1);
  assert.equal((await call('grants', {}, bob)).received[0].agentName, 'billing');
  await call('revoke', { id: grant.id }, alice);
  await fails(call('read', { agent: 'billing' }, bob), 403);
  // the question bob asked before the revocation is never delivered to alice's worker
  const p = await call('poll', {}, alice);
  assert.equal(p.asks.length, 0);
  assert.equal((await call('result', { id: ask.id }, bob)).status, 'failed');
});

test('grants expire', async () => {
  await call('grant', { to: 'carol', agent: '*', level: 'read', hours: 0.000001 }, alice);
  await new Promise((r) => setTimeout(r, 20));
  await fails(call('read', { agent: 'billing' }, carol), 403);
});

test('request, grant from the request, then ask', async () => {
  const { request } = await call('request', { to: '@alice', about: 'how are refunds retried?', agent: 'billing' }, carol);
  assert.equal(request.status, 'pending');
  const inc = (await call('requests', {}, alice)).incoming;
  assert.equal(inc[0].from.handle, 'carol');
  assert.equal(inc[0].agentName, 'billing');
  await fails(call('respond', { id: request.id, action: 'grant' }, bob), 404);
  await call('respond', { id: request.id, action: 'grant', agent: { id: 'sess-1', name: 'billing' } }, alice);
  const out = (await call('requests', {}, carol)).outgoing[0];
  assert.equal(out.status, 'granted');
  assert.equal(out.level, 'ask');
  await call('ask', { agent: 'billing', question: 'how are refunds retried?' }, carol);
  await fails(call('respond', { id: request.id, action: 'decline' }, alice), 409);
});

test('standing access for the whole team', async () => {
  const dan = (await call('join', { invite: (await call('invite', {}, alice)).invite, name: 'dan' })).token;
  await fails(call('read', { agent: 'billing' }, dan), 403);
  assert.equal((await call('open', { set: true, level: 'ask' }, alice)).level, 'ask');
  await call('ask', { agent: 'billing', question: 'hi' }, dan);
  await call('open', { set: true, level: 'off' }, alice);
  await fails(call('read', { agent: 'billing' }, dan), 403);
});

test('members, and only the admin removes people', async () => {
  const { members } = await call('members', {}, bob);
  assert.deepEqual(members.map((m) => m.handle), ['alice', 'bob', 'carol', 'dan']);
  assert.equal(members[0].admin, true);
  assert.equal(members[0].shared, 1);
  await fails(call('remove', { member: 'carol' }, bob), 403);
  await call('remove', { member: '@carol' }, alice);
  await fails(call('agents', {}, carol), 401);
  assert.equal((await call('grants', {}, alice)).given.length, 0, 'grants to a removed member end');
});
