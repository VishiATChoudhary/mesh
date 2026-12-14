// Accounts mode: sharing, asking and access between people. Grants belong to the person and live while the two
// are connected (a shared team or trust); open access is per team and explicit; trust alone shows nothing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createHub } from '../hub.mjs';
import { upsertUser, newToken, newSession } from '../accounts.mjs';

const fake = { id: 'x', secret: 'y', authorize: 'http://x/a', token: 'http://x/t', api: 'http://x/api', userinfo: 'http://x/u' };
let hub, db, url;
const post = async (route, body, token, headers = {}) => {
  const r = await fetch(`${url}/v1/${route}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, body: JSON.stringify(body || {}) });
  const json = await r.json();
  return { ...json, status: r.status, json }; // json.status is a question's own status
};
let n = 500;
async function person(login) {
  const user = await upsertUser(db, { provider: 'github', pid: ++n, email: `${login}@${login}.test`, verified: true, name: login, login });
  return { user, token: await newToken(db, user.id, 'test'), handle: user.handle };
}
const ok = (r) => { assert.equal(r.status, 200, JSON.stringify(r)); return r; };

// Ana owns two organizations; team A lives in the first, team B in the second, and Kaan is on both.
// Lee is in a third organization and trusts Ana and Kaan.
async function world(tag) {
  const ana = await person(`ana${tag}`), kaan = await person(`kaan${tag}`), lee = await person(`lee${tag}`);
  const o1 = ok(await post('org/create', { name: `One ${tag}` }, ana.token)).org;
  const o2 = ok(await post('org/create', { name: `Two ${tag}` }, ana.token)).org;
  ok(await post('org/create', { name: `Lee ${tag}` }, lee.token));
  const A = ok(await post('team/create', { org: o1.id, name: 'A' }, ana.token)).team;
  const B = ok(await post('team/create', { org: o2.id, name: 'B' }, ana.token)).team;
  for (const [org, team] of [[o1, A], [o2, B]]) {
    const inv = ok(await post('org/invite', { org: org.id, team: team.id }, ana.token)).invite;
    ok(await post('invite/accept', { id: inv.id }, kaan.token));
  }
  for (const who of [ana, kaan]) {
    const t = ok(await post('trust/request', { to: `@${lee.handle}` }, who.token));
    ok(await post('trust/accept', { id: t.id }, lee.token));
  }
  return { ana, kaan, lee, o1, o2, A, B };
}

before(async () => {
  hub = createHub({ db: ':memory:', secret: 'test', providers: { github: fake } });
  await new Promise((r) => hub.server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${hub.server.address().port}`;
  await hub.ready();
  db = hub.db;
});
after(async () => { hub.server.closeAllConnections(); await new Promise((r) => hub.server.close(r)); });

test('see, grant, ask, answer; trust shows nothing; removal from one team keeps access, from the last ends it', async () => {
  const { ana, kaan, lee, o1, o2 } = await world('1');
  ok(await post('publish', { agents: [{ local: 'sess-1', name: 'billing', kind: 'claude', project: 'pay', summary: 'refunds', digest: 'chose Postgres', teams: null }] }, kaan.token));
  const address = `billing@${kaan.handle}`;

  // Kaan sees his own agent as owner, with its local id and the teams it shows on
  const own = ok(await post('agents', {}, kaan.token)).agents;
  assert.equal(own.length, 1);
  assert.equal(own[0].level, 'owner');
  assert.equal(own[0].local, 'sess-1');
  assert.equal(own[0].address, address);

  // Ana sees the name only, and cannot read it
  let seen = ok(await post('agents', {}, ana.token)).agents;
  assert.equal(seen.length, 1);
  assert.deepEqual([seen[0].address, seen[0].owner, seen[0].level, seen[0].summary, seen[0].project, seen[0].local], [address, kaan.handle, 'see', '', '', undefined]);
  assert.deepEqual(seen[0].teams.sort(), ['A', 'B', 'everyone', 'everyone']);
  let r = await post('read', { agent: address }, ana.token);
  assert.equal(r.status, 403);
  assert.match(r.error, /mesh request @/);
  assert.equal((await post('ask', { agent: 'billing', question: 'why?' }, ana.token)).status, 403);

  // trust alone shows Lee nothing
  assert.deepEqual(ok(await post('agents', {}, lee.token)).agents, []);
  assert.equal((await post('read', { agent: address }, lee.token)).status, 404);

  // Kaan grants Ana ask: Ana asks, Kaan's worker polls and answers, Ana gets the answer
  const g = ok(await post('grant', { to: `@${ana.handle}`, agent: 'billing', level: 'ask' }, kaan.token)).grant;
  assert.deepEqual([g.owner.handle, g.to.handle, g.agentName, g.level, g.active], [kaan.handle, ana.handle, 'billing', 'ask', true]);
  seen = ok(await post('agents', {}, ana.token)).agents;
  assert.equal(seen[0].level, 'ask');
  assert.equal(seen[0].granted, true);
  assert.equal(seen[0].summary, 'refunds');
  assert.equal(ok(await post('read', { agent: address }, ana.token)).digest, 'chose Postgres');
  const q = ok(await post('ask', { agent: address, question: 'why Postgres?', from: 'claude' }, ana.token));
  assert.equal(q.agent, address);
  const polled = ok(await post('poll', { wait: 0 }, kaan.token));
  assert.equal(polled.asks.length, 1);
  assert.deepEqual(polled.asks[0], { id: q.id, conv: q.conv, local: 'sess-1', question: 'why Postgres?', from: `claude@${ana.handle}` });
  assert.equal(ok(await post('answer', { id: q.id, answer: 'joins' }, kaan.token)).ok, true);
  const res = ok(await post('result', { id: q.id }, ana.token));
  assert.deepEqual([res.json.status, res.answer], ['answered', 'joins']);
  const mine = ok(await post('poll', { wait: 0 }, ana.token));
  assert.equal(mine.answers.length, 0); // result collected it
  assert.equal((await post('result', { id: q.id }, lee.token)).status, 404); // nobody else's question

  // grants and their views
  const gs = ok(await post('grants', {}, kaan.token));
  assert.equal(gs.given.length, 1);
  assert.equal(gs.received.length, 0);
  assert.equal(ok(await post('grants', {}, ana.token)).received[0].id, g.id);

  // Kaan grants Lee (trusted, another org) read: Lee reads, cannot ask
  ok(await post('grant', { to: `@${lee.handle}`, agent: 'billing', level: 'read' }, kaan.token));
  const leeSees = ok(await post('agents', {}, lee.token)).agents;
  assert.deepEqual([leeSees.length, leeSees[0].level, leeSees[0].granted], [1, 'read', true]);
  assert.deepEqual(leeSees[0].teams, []);
  assert.equal(ok(await post('read', { agent: address }, lee.token)).digest, 'chose Postgres');
  assert.equal((await post('ask', { agent: address, question: 'x' }, lee.token)).status, 403);

  // Kaan leaves the first organization (team A and its everyone): Ana still asks, through B
  ok(await post('org/remove', { org: o1.id, user: kaan.user.id }, ana.token));
  const viaB = ok(await post('agents', {}, ana.token)).agents;
  assert.deepEqual(viaB[0].teams.sort(), ['B', 'everyone']);
  const q2 = ok(await post('ask', { agent: address, question: 'still there?' }, ana.token));

  // Kaan leaves the second as well: they share nothing, so the grant ends; the queued ask fails at delivery
  ok(await post('org/remove', { org: o2.id, user: kaan.user.id }, ana.token));
  assert.deepEqual(ok(await post('agents', {}, ana.token)).agents, []);
  r = await post('ask', { agent: address, question: 'hello?' }, ana.token);
  assert.ok([403, 404].includes(r.status));
  assert.equal(ok(await post('poll', { wait: 0 }, kaan.token)).asks.length, 0);
  const failed = ok(await post('result', { id: q2.id }, ana.token));
  assert.deepEqual([failed.json.status, failed.error], ['failed', 'access ended before it was answered']);
  assert.deepEqual(ok(await post('grants', {}, ana.token)).received, []); // the grant ended with the connection
  assert.equal((await post('grant', { to: `@${ana.handle}`, agent: 'billing', level: 'ask' }, kaan.token)).status, 404); // not connected
  // Lee is still trusted, so Lee's grant still works
  assert.equal(ok(await post('read', { agent: address }, lee.token)).digest, 'chose Postgres');
  // revoking it ends it at once
  const leeGrant = ok(await post('grants', {}, lee.token)).received[0];
  ok(await post('revoke', { id: leeGrant.id }, kaan.token));
  assert.deepEqual(ok(await post('agents', {}, lee.token)).agents, []);
});

test('open access is per team and explicit; a share narrowed to a team hides it from the others', async () => {
  const { ana, kaan, o2, B } = await world('2');
  const mia = await person('mia2');
  const inv = ok(await post('org/invite', { org: o2.id, team: B.id }, ana.token)).invite;
  ok(await post('invite/accept', { id: inv.id }, mia.token));
  ok(await post('publish', { agents: [{ local: 's1', name: 'billing', kind: 'claude', summary: 'refunds', digest: 'd' }] }, kaan.token));
  const address = `billing@${kaan.handle}`;
  assert.equal(ok(await post('agents', {}, mia.token)).agents[0].level, 'see');

  // open without a team is refused: never implied, not even for everyone
  assert.equal((await post('open', { set: true, level: 'ask' }, kaan.token)).status, 400);
  assert.equal((await post('open', { set: true, level: 'ask', team: 'nope' }, kaan.token)).status, 400);
  const o = ok(await post('open', { set: true, level: 'ask', team: 'B' }, kaan.token));
  assert.equal(o.level, 'ask');
  assert.deepEqual(o.teams, [{ team: 'B', level: 'ask' }]);
  assert.equal(ok(await post('agents', {}, mia.token)).agents[0].level, 'ask');
  const q = ok(await post('ask', { agent: address, question: 'q?' }, mia.token));
  assert.equal(ok(await post('poll', { wait: 0 }, kaan.token)).asks[0].id, q.id);
  assert.equal(ok(await post('open', {}, kaan.token)).teams.length, 1);

  // narrowed to A: Mia (on B only) no longer sees it, even with B open; Ana (on A) still does
  ok(await post('publish', { agents: [{ local: 's1', name: 'billing', kind: 'claude', summary: 'refunds', teams: ['A'] }] }, kaan.token));
  assert.deepEqual(ok(await post('agents', {}, mia.token)).agents, []);
  assert.equal((await post('ask', { agent: address, question: 'q?' }, mia.token)).status, 404);
  const anaSees = ok(await post('agents', {}, ana.token)).agents;
  assert.deepEqual([anaSees[0].level, anaSees[0].teams], ['see', ['A']]);
  assert.deepEqual(ok(await post('agents', {}, kaan.token)).agents[0].teams, ['A']);
  // a team name that is not (or no longer) one of mine is dropped, never widening: the share is on no team at all
  ok(await post('publish', { agents: [{ local: 's1', name: 'billing', teams: ['Nope'] }] }, kaan.token));
  assert.deepEqual(ok(await post('agents', {}, mia.token)).agents, []);
  assert.deepEqual(ok(await post('agents', {}, ana.token)).agents, []);
  // closing B
  ok(await post('open', { set: true, level: 'off', team: 'B' }, kaan.token));
  assert.equal(ok(await post('open', {}, kaan.token)).teams.length, 0);
});

test('members, requests and respond between people', async () => {
  const { ana, kaan, lee } = await world('3');
  const stranger = await person('stranger3');
  const { members } = ok(await post('members', {}, ana.token));
  const by = Object.fromEntries(members.map((m) => [m.handle, m]));
  assert.ok(by[ana.handle].you);
  assert.deepEqual([by[kaan.handle].teams.sort(), by[kaan.handle].trusted], [['A', 'B', 'everyone', 'everyone'], false]);
  assert.deepEqual([by[lee.handle].teams, by[lee.handle].trusted], [[], true]);
  assert.equal(by[stranger.handle], undefined);

  // Lee (trusted) asks Kaan for access; strangers cannot
  assert.equal((await post('request', { to: `@${kaan.handle}`, about: 'billing' }, stranger.token)).status, 404);
  const rq = ok(await post('request', { to: `@${kaan.handle}`, about: 'how do refunds work', level: 'ask' }, lee.token)).request;
  assert.deepEqual([rq.from.handle, rq.to.handle, rq.status], [lee.handle, kaan.handle, 'pending']);
  const { incoming, outgoing } = ok(await post('requests', {}, kaan.token));
  assert.deepEqual([incoming.length, outgoing.length, incoming[0].id], [1, 0, rq.id]);
  ok(await post('publish', { agents: [{ local: 's9', name: 'refunds', summary: 's', digest: 'x' }] }, kaan.token));
  const done = ok(await post('respond', { id: rq.id, action: 'grant', agent: 's9' }, kaan.token));
  assert.deepEqual([done.grant.level, done.grant.agentName], ['ask', 'refunds']);
  assert.equal(ok(await post('requests', {}, lee.token)).outgoing[0].status, 'granted');
  assert.equal(ok(await post('agents', {}, lee.token)).agents[0].level, 'ask');
  assert.equal((await post('respond', { id: rq.id, action: 'grant' }, kaan.token)).status, 409);
  // grant to oneself or to nobody
  assert.equal((await post('grant', { to: `@${kaan.handle}`, level: 'ask' }, kaan.token)).status, 400);
  assert.equal((await post('grant', { to: '@nobody-here', level: 'ask' }, kaan.token)).status, 404);
});

test('a signed-in browser reaches the same routes, same-origin only', async () => {
  const { ana } = await world('4');
  const raw = await newSession(db, ana.user.id);
  const cookie = { cookie: `mesh_session=${raw}` };
  assert.equal((await post('agents', {}, null, { ...cookie, origin: url })).status, 200);
  assert.equal((await post('agents', {}, null, { ...cookie, origin: 'https://evil.test' })).status, 403);
});

test('old endpoints in accounts mode: member tokens 401, anonymous teams and join 403', async () => {
  const body = Buffer.from(JSON.stringify({ k: 'member', m: 'x', t: 'y' })).toString('base64url');
  const member = `${body}.${crypto.createHmac('sha256', 'test').update(body).digest('base64url')}`;
  const r = await post('agents', {}, member);
  assert.equal(r.status, 401);
  assert.match(r.error, /run `mesh login`/);
  for (const route of ['teams', 'join']) {
    const x = await post(route, { team: 'T', name: 'a', invite: 'x' });
    assert.equal(x.status, 403);
    assert.match(x.error, /mesh login/);
  }
});

test('teams/list reports org owners and admins as admins of every team in their org', async () => {
  const { ana, kaan, o1 } = await world('5');
  const t = ok(await post('team/create', { org: o1.id, name: 'Kaans' }, kaan.token)).team;
  const list = ok(await post('teams/list', { org: o1.id }, ana.token)).teams;
  assert.ok(list.every((x) => x.admin)); // owner: everyone and A (Ana is not on Kaans)
  ok(await post('team/add', { team: t.id, user: ana.user.id }, ana.token));
  assert.equal(ok(await post('teams/list', { org: o1.id }, ana.token)).teams.find((x) => x.id === t.id).admin, true);
  const kl = ok(await post('teams/list', { org: o1.id }, kaan.token)).teams;
  assert.deepEqual(kl.map((x) => [x.name, x.admin]).sort(), [['A', false], ['Kaans', true], ['everyone', false]]);
});

test('a grant ends when the connection ends: reconnecting later does not revive it', async () => {
  const { ana, kaan, lee, o1, o2, B } = await world('6');
  ok(await post('publish', { agents: [{ local: 'a1', name: 'notes', summary: 's', digest: 'd' }] }, ana.token));
  ok(await post('grant', { to: `@${kaan.handle}`, agent: 'notes', level: 'ask' }, ana.token));
  ok(await post('request', { to: `@${ana.handle}`, about: 'more please' }, kaan.token));
  assert.equal(ok(await post('agents', {}, kaan.token)).agents[0].level, 'ask');
  ok(await post('org/remove', { org: o1.id, user: kaan.user.id }, ana.token));
  assert.equal(ok(await post('grants', {}, ana.token)).given.length, 1); // still connected through Two
  ok(await post('org/remove', { org: o2.id, user: kaan.user.id }, ana.token));
  assert.deepEqual(ok(await post('grants', {}, ana.token)).given, []);
  assert.deepEqual(ok(await post('grants', {}, kaan.token)).received, []);
  assert.equal(ok(await post('requests', {}, kaan.token)).outgoing[0].status, 'cancelled');
  // back on team B: Kaan sees the name again, nothing more
  const inv = ok(await post('org/invite', { org: o2.id, team: B.id }, ana.token)).invite;
  ok(await post('invite/accept', { id: inv.id }, kaan.token));
  const back = ok(await post('agents', {}, kaan.token)).agents;
  assert.deepEqual([back.length, back[0].level, back[0].granted], [1, 'see', undefined]);

  // trust removal ends a grant that rested on trust alone
  ok(await post('grant', { to: `@${lee.handle}`, agent: 'notes', level: 'read' }, ana.token));
  assert.equal(ok(await post('agents', {}, lee.token)).agents[0].level, 'read');
  ok(await post('trust/remove', { user: ana.user.id }, lee.token));
  ok(await post('trust/request', { to: `@${lee.handle}` }, ana.token)).id;
  const again = ok(await post('trust/list', {}, lee.token)).incoming[0].id;
  ok(await post('trust/accept', { id: again }, lee.token));
  assert.deepEqual(ok(await post('agents', {}, lee.token)).agents, []);

  // leaving a team drops open access set on it
  ok(await post('open', { set: true, level: 'ask', team: 'B' }, kaan.token));
  ok(await post('team/leave', { team: B.id }, kaan.token));
  assert.equal(await db.get('SELECT 1 AS x FROM uopen WHERE user = ?', [kaan.user.id]), undefined);
});

test('one account on two machines: each daemon gets only its own sessions\' questions and its own answers', async () => {
  const { ana, kaan } = await world('7');
  const kaan2 = await newToken(db, kaan.user.id, 'second machine');
  const ana2 = await newToken(db, ana.user.id, 'second machine');
  ok(await post('publish', { agents: [{ local: 'on-a', name: 'alpha', summary: 's' }] }, kaan.token));
  ok(await post('publish', { agents: [{ local: 'on-b', name: 'beta', summary: 's' }] }, kaan2));
  ok(await post('grant', { to: `@${ana.handle}`, level: 'ask' }, kaan.token));
  const q = ok(await post('ask', { agent: `alpha@${kaan.handle}`, question: 'a?' }, ana2));
  assert.deepEqual(ok(await post('poll', { wait: 0 }, kaan2)).asks, []);
  const onA = ok(await post('poll', { wait: 0 }, kaan.token)).asks;
  assert.deepEqual(onA.map((x) => [x.id, x.local]), [[q.id, 'on-a']]);
  ok(await post('answer', { id: q.id, answer: 'yes' }, kaan.token));
  // the answer goes to the machine that asked
  assert.deepEqual(ok(await post('poll', { wait: 0 }, ana.token)).answers, []);
  assert.deepEqual(ok(await post('poll', { wait: 0 }, ana2)).answers.map((x) => x.id), [q.id]);
  // B publishing does not keep A's session looking online
  await db.run('UPDATE uagents SET updated = 0 WHERE id = ?', [`${kaan.user.id}:on-a`]);
  ok(await post('publish', { agents: [] }, kaan2));
  const seen = Object.fromEntries(ok(await post('agents', {}, ana.token)).agents.map((a) => [a.name, a.online]));
  assert.deepEqual(seen, { alpha: false, beta: true });
});

test('what you set for one person wins over their team\'s open access, lower ("none") or not, per agent before for all', async () => {
  const { ana, kaan, o2, B } = await world('9');
  const mia = await person('mia9');
  const inv = ok(await post('org/invite', { org: o2.id, team: B.id }, ana.token)).invite;
  ok(await post('invite/accept', { id: inv.id }, mia.token));
  ok(await post('publish', { agents: [{ local: 's1', name: 'billing', kind: 'claude', summary: 'refunds', digest: 'd' }, { local: 's2', name: 'web', kind: 'codex', summary: 'ui', digest: 'd' }] }, kaan.token));
  ok(await post('open', { set: true, level: 'ask', team: 'B' }, kaan.token));
  const lv = async () => Object.fromEntries(ok(await post('agents', {}, mia.token)).agents.map((a) => [a.name, a.level]));
  assert.deepEqual(await lv(), { billing: 'ask', web: 'ask' });

  // per agent: listed but closed, and asking is refused; the other agent keeps the team's level
  const g = ok(await post('grant', { to: `@${mia.handle}`, agent: 's1', level: 'none' }, kaan.token)).grant;
  assert.equal(g.level, 'none');
  assert.deepEqual(await lv(), { billing: 'see', web: 'ask' });
  assert.equal((await post('ask', { agent: `billing@${kaan.handle}`, question: 'q?' }, mia.token)).status, 403);
  const listed = ok(await post('agents', {}, mia.token)).agents.find((a) => a.name === 'billing');
  assert.equal(listed.summary, '');

  // for all, with a specific grant above it: the specific one wins on its agent
  ok(await post('grant', { to: `@${mia.handle}`, agent: '*', level: 'none' }, kaan.token));
  ok(await post('grant', { to: `@${mia.handle}`, agent: 's1', level: 'read' }, kaan.token));
  assert.deepEqual(await lv(), { billing: 'read', web: 'see' });

  // revoking the blanket one gives the team's level back where nothing else is set; the setting for billing stays
  const given = ok(await post('grants', {}, kaan.token)).given;
  ok(await post('revoke', { id: given.find((x) => x.agent === '*').id }, kaan.token));
  assert.deepEqual(await lv(), { billing: 'read', web: 'ask' });
  ok(await post('revoke', { id: given.find((x) => x.agent === 's1').id }, kaan.token));
  assert.deepEqual(await lv(), { billing: 'ask', web: 'ask' });
});

test('rename: the owner names a shared session, the name outlives what the machine publishes, and nobody else can', async () => {
  const { ana, kaan } = await world('rn');
  ok(await post('publish', { agents: [{ local: 'r1', name: 'claude-pay', summary: 's' }] }, kaan.token));
  ok(await post('grant', { to: `@${ana.handle}`, agent: 'r1', level: 'read' }, kaan.token));
  assert.equal((await post('rename', { agent: 'r1', name: 'x' }, ana.token)).status, 404);
  assert.equal((await post('rename', { agent: 'r1', name: '  ' }, kaan.token)).status, 400);
  assert.equal(ok(await post('rename', { agent: 'r1', name: 'Refund Flow' }, kaan.token)).name, 'refund-flow');
  ok(await post('publish', { agents: [{ local: 'r1', name: 'claude-pay', summary: 's2' }] }, kaan.token));
  const mine = ok(await post('agents', {}, kaan.token)).agents.find((a) => a.local === 'r1');
  assert.equal(mine.name, 'refund-flow');
  assert.equal(mine.summary, 's2');
  assert.equal(ok(await post('grants', {}, kaan.token)).given.find((g) => g.agent === 'r1').agentName, 'refund-flow');
  assert.equal(ok(await post('read', { agent: `refund-flow@${kaan.handle}` }, ana.token)).agent.name, 'refund-flow');
});

test('share on the web: put a session on a team, take it off, stop sharing; the machine publishing again changes none of it', async () => {
  const { ana, kaan, A, B } = await world('sw');
  ok(await post('publish', { agents: [{ local: 'w1', name: 'web', summary: 's', teams: [A.id] }] }, kaan.token));
  const mine = async () => ok(await post('agents', {}, kaan.token)).agents.find((a) => a.local === 'w1');
  assert.deepEqual((await mine()).teamIds, [A.id]);
  assert.equal((await post('share/team', { agent: 'w1', team: B.id }, ana.token)).status, 404);
  ok(await post('share/team', { agent: 'w1', team: B.id, level: 'ask' }, kaan.token));
  assert.deepEqual((await mine()).teamIds.sort(), [A.id, B.id].sort());
  assert.equal(ok(await post('open', { team: B.id }, kaan.token)).level, 'ask');
  ok(await post('share/drop', { agent: 'w1', team: A.id }, kaan.token));
  ok(await post('publish', { agents: [{ local: 'w1', name: 'web', summary: 's2', teams: [A.id] }] }, kaan.token));
  assert.deepEqual((await mine()).teamIds, [B.id]);
  ok(await post('unshare', { agent: 'w1' }, kaan.token));
  ok(await post('publish', { agents: [{ local: 'w1', name: 'web', summary: 's3' }] }, kaan.token));
  assert.equal(await mine(), undefined);
  // once the machine lets the session go, the stop is forgotten: sharing it again works
  ok(await post('publish', { agents: [], gone: ['w1'] }, kaan.token));
  ok(await post('publish', { agents: [{ local: 'w1', name: 'web', summary: 's4' }] }, kaan.token));
  assert.equal((await mine()).summary, 's4');
});
