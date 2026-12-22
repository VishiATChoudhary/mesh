// Organizations: roles, verified domains, auto-join and invites. DNS is stubbed; nothing here touches the network.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHub } from '../hub.mjs';
import { upsertUser, newToken, finishAuth } from '../accounts.mjs';
import { autoJoin, PUBLIC_DOMAINS } from '../orgs.mjs';

const fake = { id: 'x', secret: 'y', authorize: 'http://x/a', token: 'http://x/t', api: 'http://x/api', userinfo: 'http://x/u' };
let hub, db, url;
const dns = {}; // domain -> TXT strings the stub resolver returns
const post = async (route, body, token) => {
  const r = await fetch(`${url}/v1/${route}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body || {}) });
  return { status: r.status, ...(await r.json()) };
};
let n = 100;
async function person(login, email, { verified = true, provider = 'github' } = {}) {
  const user = await upsertUser(db, { provider, pid: ++n, email, verified, name: login, login });
  return { user, token: await newToken(db, user.id, 'test') };
}
const roleOf = async (org, user) => (await db.get('SELECT role FROM org_members WHERE org = ? AND user = ?', [org, user.id]))?.role;
const inEveryone = async (org, user) => Boolean(await db.get('SELECT 1 AS x FROM members m JOIN teams t ON t.id = m.team WHERE t.org = ? AND t.everyone = 1 AND m.user = ? AND m.gone = 0', [org, user.id]));

before(async () => {
  hub = createHub({ db: ':memory:', secret: 'test', providers: { github: fake }, resolveTxt: async (d) => dns[d] || [] });
  await new Promise((r) => hub.server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${hub.server.address().port}`;
  await hub.ready();
  db = hub.db;
});
after(async () => { hub.server.closeAllConnections(); await new Promise((r) => hub.server.close(r)); });

test('creating an organization makes the creator its owner and puts them in everyone', async () => {
  const ana = await person('ana', 'ana@ana.test');
  const r = await post('org/create', { name: 'Acme Inc' }, ana.token);
  assert.equal(r.status, 200);
  assert.equal(r.org.role, 'owner');
  assert.equal(r.org.slug, 'acme-inc');
  assert.equal(await roleOf(r.org.id, ana.user), 'owner');
  assert.ok(await inEveryone(r.org.id, ana.user));
  const me = await post('me', {}, ana.token);
  assert.deepEqual(me.orgs, [{ id: r.org.id, name: 'Acme Inc', slug: 'acme-inc', role: 'owner' }]);
  assert.equal((await post('orgs', {}, ana.token)).orgs.length, 1);
  assert.equal((await post('org/create', { name: 'Acme Inc' }, ana.token)).org.slug, 'acme-inc-2');
  assert.equal((await post('org/create', { name: '  ' }, ana.token)).status, 400);
  assert.equal((await post('orgs', {}, 'mt_nope')).status, 401);
});

test('domains: admins only, public providers refused, TXT proof required, one org per verified domain', async () => {
  const ana = await person('owner1', 'o1@owner1.test');
  const bob = await person('member1', 'm1@elsewhere.test');
  const org = (await post('org/create', { name: 'Dom One' }, ana.token)).org;
  await db.run('INSERT INTO org_members (org, user, role, joined) VALUES (?, ?, ?, ?)', [org.id, bob.user.id, 'member', Date.now()]);
  assert.equal((await post('org/domain/add', { org: org.id, domain: 'dom1.test' }, bob.token)).status, 403);
  for (const d of PUBLIC_DOMAINS) assert.equal((await post('org/domain/add', { org: org.id, domain: d }, ana.token)).status, 400);
  assert.equal((await post('org/domain/add', { org: org.id, domain: 'not a domain' }, ana.token)).status, 400);
  const add = await post('org/domain/add', { org: org.id, domain: 'DOM1.test' }, ana.token);
  assert.equal(add.status, 200);
  assert.match(add.txt, /^mesh-verify=[0-9a-f]{32}$/);
  assert.equal((await post('org/domain/verify', { org: org.id, domain: 'dom1.test' }, ana.token)).status, 400); // no record yet
  dns['dom1.test'] = ['v=spf1 -all', 'mesh-verify=somethingelse'];
  assert.equal((await post('org/domain/verify', { org: org.id, domain: 'dom1.test' }, ana.token)).status, 400);
  dns['dom1.test'] = ['v=spf1 -all', add.txt];
  const ok = await post('org/domain/verify', { org: org.id, domain: 'dom1.test' }, ana.token);
  assert.equal(ok.status, 200);
  assert.equal(ok.verified, true);
  // a second organization can claim the domain but never verify it, even with the right record in DNS
  const eve = await person('eve', 'eve@eve.test');
  const other = (await post('org/create', { name: 'Impostor' }, eve.token)).org;
  const claim = await post('org/domain/add', { org: other.id, domain: 'dom1.test' }, eve.token);
  dns['dom1.test'] = [add.txt, claim.txt];
  assert.equal((await post('org/domain/verify', { org: other.id, domain: 'dom1.test' }, eve.token)).status, 409);
  // outsiders learn nothing about an organization
  assert.equal((await post('org/domain/add', { org: org.id, domain: 'x.test' }, eve.token)).status, 404);
  assert.equal((await post('org/members', { org: org.id }, eve.token)).status, 404);
});

test('verifying a domain joins existing users with a verified address there, and only them', async () => {
  const ana = await person('owner2', 'o2@other2.test');
  const sam = await person('sam', 'sam@acme.test');
  const fakeSam = await person('fakesam', 'fake@acme.test', { verified: false });
  const sub = await person('subdomain', 'x@mail.acme.test');
  const tricky = await person('tricky', 'x@notacme.test');
  const org = (await post('org/create', { name: 'Acme Test' }, ana.token)).org;
  const { txt } = await post('org/domain/add', { org: org.id, domain: 'acme.test' }, ana.token);
  dns['acme.test'] = [txt];
  assert.equal((await post('org/domain/verify', { org: org.id, domain: 'acme.test' }, ana.token)).status, 200);
  assert.equal(await roleOf(org.id, sam.user), 'member');
  assert.ok(await inEveryone(org.id, sam.user));
  assert.equal(await roleOf(org.id, fakeSam.user), undefined);
  assert.equal(await roleOf(org.id, sub.user), undefined);
  assert.equal(await roleOf(org.id, tricky.user), undefined);
  // a new user signing in later joins through autoJoin; an unverified address never does
  const late = await person('late', 'late@acme.test');
  await autoJoin(db, late.user);
  assert.equal(await roleOf(org.id, late.user), 'member');
  const unverified = await person('unverified', 'u@acme.test', { verified: false });
  await autoJoin(db, unverified.user);
  assert.equal(await roleOf(org.id, unverified.user), undefined);
  // an unverified claim of another organization joins nobody
  const eve = await person('eve2', 'eve2@eve2.test');
  const other = (await post('org/create', { name: 'Claimer' }, eve.token)).org;
  await post('org/domain/add', { org: other.id, domain: 'acme.test' }, eve.token);
  await autoJoin(db, late.user);
  assert.equal(await roleOf(other.id, late.user), undefined);
});

test('signing in through the callback runs autoJoin', async () => {
  const ana = await person('owner3', 'o3@other3.test');
  const org = (await post('org/create', { name: 'Signin Co' }, ana.token)).org;
  const { txt } = await post('org/domain/add', { org: org.id, domain: 'signin.test' }, ana.token);
  dns['signin.test'] = [txt];
  await post('org/domain/verify', { org: org.id, domain: 'signin.test' }, ana.token);
  const real = globalThis.fetch;
  globalThis.fetch = async (u, init) => {
    const s = String(u);
    const j = (v) => new Response(JSON.stringify(v), { status: 200, headers: { 'content-type': 'application/json' } });
    if (s === fake.token) return j({ access_token: 'a' });
    if (s === `${fake.api}/user`) return j({ id: 9001, login: 'newbie', name: 'New Bie' });
    if (s === `${fake.api}/user/emails`) return j([{ email: 'newbie@signin.test', primary: true, verified: true }]);
    return real(u, init);
  };
  try {
    await db.run('INSERT INTO oauth_states (state, provider, verifier, next, created) VALUES (?, ?, ?, ?, ?)', ['st1', 'github', null, '/app', Date.now()]);
    const { user } = await finishAuth(db, 'github', fake, { state: 'st1', code: 'c' }, 'http://hub');
    assert.equal(await roleOf(org.id, user), 'member');
  } finally { globalThis.fetch = real; }
});

test('a removed or departed user does not rejoin on the next sign-in', async () => {
  const ana = await person('owner4', 'o4@other4.test');
  const kim = await person('kim', 'kim@gone.test');
  const lee = await person('lee', 'lee@gone.test');
  const org = (await post('org/create', { name: 'Gone Co' }, ana.token)).org;
  const { txt } = await post('org/domain/add', { org: org.id, domain: 'gone.test' }, ana.token);
  dns['gone.test'] = [txt];
  await post('org/domain/verify', { org: org.id, domain: 'gone.test' }, ana.token);
  assert.equal(await roleOf(org.id, kim.user), 'member');
  assert.equal((await post('org/remove', { org: org.id, user: kim.user.id }, lee.token)).status, 403); // a member cannot remove
  assert.equal((await post('org/remove', { org: org.id, user: kim.user.id }, ana.token)).status, 200);
  assert.equal(await roleOf(org.id, kim.user), undefined);
  assert.equal(await inEveryone(org.id, kim.user), false);
  await autoJoin(db, kim.user);
  assert.equal(await roleOf(org.id, kim.user), undefined);
  assert.equal((await post('org/leave', { org: org.id }, lee.token)).status, 200);
  await autoJoin(db, lee.user);
  assert.equal(await roleOf(org.id, lee.user), undefined);
  assert.equal((await post('org/members', { org: org.id }, ana.token)).members.length, 1);
});

test('roles: an organization always keeps one owner, and only owners change owners', async () => {
  const ana = await person('owner5', 'o5@o5.test');
  const bo = await person('bo', 'bo@o5.test');
  const cy = await person('cy', 'cy@o5.test');
  const org = (await post('org/create', { name: 'Roles Co' }, ana.token)).org;
  for (const p of [bo, cy]) await db.run('INSERT INTO org_members (org, user, role, joined) VALUES (?, ?, ?, ?)', [org.id, p.user.id, 'member', Date.now()]);
  assert.equal((await post('org/remove', { org: org.id, user: ana.user.id }, ana.token)).status, 400);
  assert.equal((await post('org/leave', { org: org.id }, ana.token)).status, 400);
  assert.equal((await post('org/role', { org: org.id, user: ana.user.id, role: 'member' }, ana.token)).status, 400);
  assert.equal((await post('org/role', { org: org.id, user: bo.user.id, role: 'admin' }, ana.token)).status, 200);
  assert.equal((await post('org/role', { org: org.id, user: cy.user.id, role: 'admin' }, cy.token)).status, 403);
  assert.equal((await post('org/role', { org: org.id, user: cy.user.id, role: 'owner' }, bo.token)).status, 403); // admins cannot mint owners
  assert.equal((await post('org/role', { org: org.id, user: ana.user.id, role: 'member' }, bo.token)).status, 403);
  assert.equal((await post('org/remove', { org: org.id, user: ana.user.id }, bo.token)).status, 403);
  assert.equal((await post('org/role', { org: org.id, user: bo.user.id, role: 'owner' }, ana.token)).status, 200);
  assert.equal((await post('org/role', { org: org.id, user: ana.user.id, role: 'member' }, ana.token)).status, 200);
  assert.equal((await post('org/leave', { org: org.id }, bo.token)).status, 400); // bo is now the last owner
  assert.equal((await post('org/role', { org: org.id, user: bo.user.id, role: 'wizard' }, bo.token)).status, 400);
});

test('invites: link, addressed to a handle or email, expiry, single use', async () => {
  const ana = await person('owner6', 'o6@o6.test');
  const kaan = await person('kaan', 'kaan@kaan.test');
  const zed = await person('zed', 'zed@zed.test');
  const gmailUser = await person('gm', 'gm@gmail.com', { provider: 'google' });
  const org = (await post('org/create', { name: 'Invite Co' }, ana.token)).org;
  assert.equal((await post('org/invite', { org: org.id }, kaan.token)).status, 404); // not a member
  // link invite
  const link = (await post('org/invite', { org: org.id, role: 'admin' }, ana.token)).invite;
  assert.match(link.id, /^i_[0-9a-f]+\.[\w-]+$/);
  assert.ok(link.url.includes('invite='));
  assert.equal((await post('invite/accept', { id: link.id.split('.')[0] }, zed.token)).status, 404); // no signature
  assert.equal((await post('invite/accept', { id: `${link.id}x` }, zed.token)).status, 404);
  assert.equal((await post('invite/accept', { id: link.id }, zed.token)).status, 200);
  assert.equal(await roleOf(org.id, zed.user), 'admin');
  assert.ok(await inEveryone(org.id, zed.user));
  assert.equal((await post('invite/accept', { id: link.id }, kaan.token)).status, 404); // used
  // addressed to a github handle
  const toKaan = (await post('org/invite', { org: org.id, for: '@Kaan' }, ana.token)).invite;
  assert.deepEqual((await post('invites', {}, zed.token)).invites, []);
  assert.equal((await post('invite/accept', { id: toKaan.id }, zed.token)).status, 404); // not addressed to zed
  const mine = (await post('invites', {}, kaan.token)).invites;
  assert.equal(mine.length, 1);
  assert.equal(mine[0].org.name, 'Invite Co');
  assert.equal(mine[0].role, 'member');
  assert.equal((await post('invite/accept', { id: toKaan.id }, kaan.token)).status, 200);
  assert.equal(await roleOf(org.id, kaan.user), 'member');
  assert.deepEqual((await post('invites', {}, kaan.token)).invites, []);
  // addressed to an email: only a verified address of that person matches
  const toMail = (await post('org/invite', { org: org.id, for: 'GM@gmail.com' }, ana.token)).invite;
  assert.equal((await post('invites', {}, gmailUser.token)).invites.length, 1);
  const spoof = await person('spoof', 'gm@gmail.com', { verified: false });
  assert.equal((await post('invites', {}, spoof.token)).invites.length, 0);
  assert.equal((await post('invite/accept', { id: toMail.id }, spoof.token)).status, 404);
  assert.equal((await post('invite/accept', { id: toMail.id }, gmailUser.token)).status, 200);
  // a Google user whose handle equals the handle in an invite is not that GitHub user
  const toGh = (await post('org/invite', { org: org.id, for: '@ghosty' }, ana.token)).invite;
  const ghost = await person('ghosty', 'gh@gh.test', { provider: 'google' });
  assert.equal(ghost.user.handle, 'ghosty');
  assert.equal((await post('invite/accept', { id: toGh.id }, ghost.token)).status, 404);
  assert.deepEqual((await post('invites', {}, ghost.token)).invites, []);
  // expired
  const old = (await post('org/invite', { org: org.id }, ana.token)).invite;
  await db.run('UPDATE org_invites SET expires = ? WHERE id = ?', [Date.now() - 1000, old.id.split('.')[0]]);
  const late = await person('late2', 'l@l.test');
  assert.equal((await post('invite/accept', { id: old.id }, late.token)).status, 400);
  assert.equal(await roleOf(org.id, late.user), undefined);
  // bad inputs
  assert.equal((await post('org/invite', { org: org.id, for: 'not valid' }, ana.token)).status, 400);
  assert.equal((await post('org/invite', { org: org.id, role: 'owner' }, zed.token)).status, 403); // admin cannot invite owners
  assert.equal((await post('org/invite', { org: org.id, team: 'nope' }, ana.token)).status, 404);
});

test('an explicit invitation lets someone who left come back', async () => {
  const ana = await person('owner7', 'o7@o7.test');
  const dee = await person('dee', 'dee@o7.test');
  const org = (await post('org/create', { name: 'Back Co' }, ana.token)).org;
  const first = (await post('org/invite', { org: org.id }, ana.token)).invite;
  await post('invite/accept', { id: first.id }, dee.token);
  await post('org/leave', { org: org.id }, dee.token);
  assert.equal(await roleOf(org.id, dee.user), undefined);
  const again = (await post('org/invite', { org: org.id }, ana.token)).invite;
  assert.equal((await post('invite/accept', { id: again.id }, dee.token)).status, 200);
  assert.equal(await roleOf(org.id, dee.user), 'member');
  assert.ok(await inEveryone(org.id, dee.user));
});

test('domain removal and the verified-domain index', async () => {
  const ana = await person('owner8', 'o8@o8.test');
  const org = (await post('org/create', { name: 'Rm Co' }, ana.token)).org;
  const { txt } = await post('org/domain/add', { org: org.id, domain: 'rm.test' }, ana.token);
  dns['rm.test'] = [txt];
  await post('org/domain/verify', { org: org.id, domain: 'rm.test' }, ana.token);
  await assert.rejects(db.run('INSERT INTO org_domains (org, domain, verified, token) VALUES (?, ?, 1, ?)', ['o_other', 'rm.test', 't']));
  assert.equal((await post('org/domain/remove', { org: org.id, domain: 'rm.test' }, ana.token)).status, 200);
  assert.equal(await db.get('SELECT 1 AS x FROM org_domains WHERE domain = ?', ['rm.test']), undefined);
});

test('handle invites match the GitHub login, never users.handle (impersonation by handle squatting)', async () => {
  const ana = await person('owner9', 'o9@o9.test');
  const org = (await post('org/create', { name: 'Squat Co' }, ana.token)).org;
  // Mallory signs in with Google first and takes the handle "squat", then links her own GitHub account by verified email
  const g = await upsertUser(db, { provider: 'google', pid: 'g-mal', email: 'squat@mallory.test', verified: true, name: 'Squat' });
  assert.equal(g.handle, 'squat');
  const linked = await upsertUser(db, { provider: 'github', pid: 7777, email: 'squat@mallory.test', verified: true, login: 'mallory' });
  assert.equal(linked.id, g.id);
  const mal = { user: g, token: await newToken(db, g.id, 't') };
  // the real GitHub user kaan arrives later and becomes kaan2
  const real = await person('squat', 'squat@real.test');
  assert.equal(real.user.handle, 'squat2');
  const inv = (await post('org/invite', { org: org.id, for: '@squat' }, ana.token)).invite;
  assert.deepEqual((await post('invites', {}, mal.token)).invites, []);
  assert.equal((await post('invite/accept', { id: inv.id }, mal.token)).status, 404);
  assert.equal(await roleOf(org.id, mal.user), undefined);
  assert.equal((await post('invites', {}, real.token)).invites.length, 1);
  assert.equal((await post('invite/accept', { id: inv.id }, real.token)).status, 200);
  assert.equal(await roleOf(org.id, real.user), 'member');
  // a login change on a later sign-in is picked up
  await upsertUser(db, { provider: 'github', pid: real.user && (await db.get("SELECT pid FROM identities WHERE user = ? AND provider = 'github'", [real.user.id])).pid, verified: true, login: 'Squat-Renamed' });
  assert.equal((await db.get("SELECT login FROM identities WHERE user = ? AND provider = 'github'", [real.user.id])).login, 'squat-renamed');
});

test('org/domains lists domains with the TXT record for unverified ones, to admins only', async () => {
  const ana = await person('owner10', 'o10@o10.test');
  const bob = await person('member10', 'm10@elsewhere.test');
  const eve = await person('eve10', 'eve10@eve10.test');
  const org = (await post('org/create', { name: 'List Co' }, ana.token)).org;
  await db.run('INSERT INTO org_members (org, user, role, joined) VALUES (?, ?, ?, ?)', [org.id, bob.user.id, 'member', Date.now()]);
  const a = await post('org/domain/add', { org: org.id, domain: 'a-list.test' }, ana.token);
  const b = await post('org/domain/add', { org: org.id, domain: 'b-list.test' }, ana.token);
  dns['b-list.test'] = [b.txt];
  await post('org/domain/verify', { org: org.id, domain: 'b-list.test' }, ana.token);
  assert.deepEqual((await post('org/domains', { org: org.id }, ana.token)).domains,
    [{ domain: 'a-list.test', verified: false, txt: a.txt }, { domain: 'b-list.test', verified: true }]);
  assert.equal((await post('org/domains', { org: org.id }, bob.token)).status, 403);
  assert.equal((await post('org/domains', { org: org.id }, eve.token)).status, 404);
});

test('the OAuth callback runs autoJoin on every sign-in, not only the first', async () => {
  const ana = await person('owner11', 'o11@other11.test');
  const org = (await post('org/create', { name: 'Again Co' }, ana.token)).org;
  const real = globalThis.fetch;
  globalThis.fetch = async (u, init) => {
    const s = String(u);
    const j = (v) => new Response(JSON.stringify(v), { status: 200, headers: { 'content-type': 'application/json' } });
    if (s === fake.token) return j({ access_token: 'a' });
    if (s === `${fake.api}/user`) return j({ id: 9002, login: 'repeat', name: 'Re Peat' });
    if (s === `${fake.api}/user/emails`) return j([{ email: 'repeat@again.test', primary: true, verified: true }]);
    return real(u, init);
  };
  const signIn = async (state) => {
    await db.run('INSERT INTO oauth_states (state, provider, verifier, next, created) VALUES (?, ?, ?, ?, ?)', [state, 'github', null, '/app', Date.now()]);
    return (await finishAuth(db, 'github', fake, { state, code: 'c' }, 'http://hub')).user;
  };
  try {
    const first = await signIn('st-a');
    assert.equal(await roleOf(org.id, first), undefined); // the domain is not verified yet
    const { txt } = await post('org/domain/add', { org: org.id, domain: 'again.test' }, ana.token);
    dns['again.test'] = [txt];
    // verify without the verify-time sweep reaching this user: take them out of the people it would find
    await db.run('INSERT INTO org_domains (org, domain, verified, token) VALUES (?, ?, 1, ?) ON CONFLICT(org, domain) DO UPDATE SET verified = 1', [org.id, 'again.test', 'x']);
    const second = await signIn('st-b');
    assert.equal(second.id, first.id);
    assert.equal(await roleOf(org.id, second), 'member');
  } finally { globalThis.fetch = real; }
});

// ---- teams inside organizations, and trusted people
test('teams: a member creates one and administers it; org admins add anyone; plain members cannot', async () => {
  const { connected } = await import('../orgs.mjs');
  const owner = await person('t-owner', 't-owner@teams.test');
  const eve = await person('t-eve', 't-eve@teams.test');
  const fay = await person('t-fay', 't-fay@teams.test');
  const out = await person('t-out', 't-out@elsewhere.test');
  const org = (await post('org/create', { name: 'Teams Co' }, owner.token)).org;
  for (const p of [eve, fay]) await db.run('INSERT INTO org_members (org, user, role, joined) VALUES (?, ?, ?, ?)', [org.id, p.user.id, 'member', Date.now()]);
  await autoJoin(db, eve.user); // no verified domain: nothing happens, so join them to everyone by hand
  const every = (await post('teams/list', { org: org.id }, owner.token)).teams.find((t) => t.everyone);
  assert.ok(every && every.admin === true && every.org === org.id); // the org owner administers every team
  for (const p of [eve, fay]) await db.run('INSERT INTO members (id, team, name, created, gone, user) VALUES (?, ?, ?, ?, 0, ?)', [`m_${p.user.id}`, every.id, p.user.handle, Date.now(), p.user.id]);

  const made = await post('team/create', { org: org.id, name: 'Backend' }, eve.token);
  assert.equal(made.status, 200);
  assert.equal(made.team.admin, true);
  assert.equal((await post('team/create', { org: org.id, name: 'backend' }, eve.token)).status, 409);
  assert.equal((await post('team/create', { org: org.id, name: 'x' }, out.token)).status, 404);
  const mine = (await post('teams/list', { org: org.id }, eve.token)).teams;
  assert.deepEqual(mine.map((t) => [t.name, t.admin, t.everyone]).sort(), [['Backend', true, false], ['everyone', false, true]]);
  assert.equal((await post('teams/list', { org: org.id }, out.token)).status, 404);

  assert.equal((await post('team/add', { team: made.team.id, user: fay.user.id }, fay.token)).status, 403); // plain member, not on it
  assert.equal((await post('team/add', { team: made.team.id, user: out.user.id }, eve.token)).status, 400); // not in the org
  assert.equal((await post('team/add', { team: made.team.id, user: fay.user.id }, eve.token)).status, 200);
  assert.equal((await post('team/members', { team: made.team.id }, fay.token)).members.length, 2);
  assert.equal((await post('team/members', { team: made.team.id }, out.token)).status, 404);
  assert.equal(await connected(db, eve.user.id, fay.user.id), true);

  assert.equal((await post('team/remove', { team: made.team.id, user: eve.user.id }, fay.token)).status, 403);
  assert.equal((await post('team/remove', { team: made.team.id, user: fay.user.id }, owner.token)).status, 200); // org owner
  assert.equal((await post('team/add', { team: made.team.id, user: fay.user.id }, owner.token)).status, 200);
  assert.equal((await post('team/leave', { team: made.team.id }, fay.token)).status, 200);
  assert.equal((await post('team/members', { team: made.team.id }, eve.token)).members.length, 1);

  const refused = await post('team/remove', { team: every.id, user: fay.user.id }, owner.token);
  assert.equal(refused.status, 400);
  assert.match(refused.error, /remove them from the org instead/);
  assert.equal((await post('team/leave', { team: every.id }, fay.token)).status, 400);
  assert.equal((await post('team/add', { team: every.id, user: fay.user.id }, owner.token)).status, 400);
});

test('trust: by handle, accepted by the other side, connects without a team', async () => {
  const { connected } = await import('../orgs.mjs');
  const gus = await person('tr-gus', 'gus@trust1.test');
  const hal = await person('tr-hal', 'hal@trust2.test');
  const ivy = await person('tr-ivy', 'ivy@trust3.test');
  assert.equal(await connected(db, gus.user.id, hal.user.id), false);
  assert.equal((await post('trust/request', { to: `@${gus.user.handle}` }, gus.token)).status, 400); // yourself
  assert.equal((await post('trust/request', { to: '@nobody-has-this' }, gus.token)).status, 404);
  const asked = await post('trust/request', { to: `@${hal.user.handle}` }, gus.token);
  assert.equal(asked.status, 200);
  assert.equal(await connected(db, gus.user.id, hal.user.id), false); // pending is not trust
  assert.equal((await post('trust/request', { to: `@${hal.user.handle}` }, gus.token)).status, 200); // asking twice is harmless
  let l = await post('trust/list', {}, hal.token);
  assert.equal(l.incoming.length, 1);
  assert.equal(l.incoming[0].from.handle, gus.user.handle);
  assert.equal((await post('trust/list', {}, gus.token)).outgoing.length, 1);
  assert.equal((await post('trust/accept', { id: asked.id }, gus.token)).status, 404); // the asker cannot accept
  assert.equal((await post('trust/accept', { id: asked.id }, ivy.token)).status, 404);
  assert.equal((await post('trust/accept', { id: asked.id }, hal.token)).status, 200);
  assert.equal(await connected(db, gus.user.id, hal.user.id), true);
  assert.equal(await connected(db, hal.user.id, gus.user.id), true);
  assert.equal(await connected(db, gus.user.id, ivy.user.id), false);
  assert.equal((await post('trust/list', {}, gus.token)).trusted[0].handle, hal.user.handle);
  assert.equal(await db.get('SELECT 1 AS x FROM teams WHERE org IS NULL AND everyone = 0'), undefined); // trust creates no team
  assert.equal((await post('trust/remove', { user: gus.user.id }, hal.token)).status, 200);
  assert.equal(await connected(db, gus.user.id, hal.user.id), false);
  const again = await post('trust/request', { to: `@${gus.user.handle}` }, hal.token);
  assert.equal((await post('trust/decline', { id: again.id }, gus.token)).status, 200);
  assert.equal((await post('trust/list', {}, gus.token)).incoming.length, 0);
});

test('trust by email waits for a person with no account and binds when that verified email signs up', async () => {
  const { connected } = await import('../orgs.mjs');
  const jo = await person('tr-jo', 'jo@trust4.test');
  const asked = await post('trust/request', { to: 'Newcomer@Later.test' }, jo.token);
  assert.equal(asked.status, 200);
  assert.equal((await post('trust/list', {}, jo.token)).outgoing[0].to, 'newcomer@later.test');
  const unverified = await person('tr-un', 'newcomer@later.test', { verified: false });
  await autoJoin(db, unverified.user);
  assert.equal((await post('trust/list', {}, unverified.token)).incoming.length, 0);
  const kit = await person('tr-kit', 'newcomer@later.test');
  await autoJoin(db, kit.user);
  const inc = (await post('trust/list', {}, kit.token)).incoming;
  assert.equal(inc.length, 1);
  assert.equal(inc[0].from.handle, jo.user.handle);
  assert.equal(await connected(db, jo.user.id, kit.user.id), false);
  assert.equal((await post('trust/accept', { id: inc[0].id }, kit.token)).status, 200);
  assert.equal(await connected(db, jo.user.id, kit.user.id), true);
  // an email that already belongs to an account goes straight to that person
  const lou = await person('tr-lou', 'lou@trust5.test');
  assert.equal((await post('trust/request', { to: 'lou@trust5.test' }, jo.token)).status, 200);
  assert.equal((await post('trust/list', {}, lou.token)).incoming.length, 1);
});

test('deleting an account: typed confirmation, last owner refused, everything about the person gone', async () => {
  const ana = await person('delana', 'ana@del.test');
  const bob = await person('delbob', 'bob@del.test');
  const solo = (await post('org/create', { name: 'Solo Del' }, ana.token)).org;
  const shared = (await post('org/create', { name: 'Shared Del' }, ana.token)).org;
  await db.run('INSERT INTO org_members (org, user, role, joined) VALUES (?, ?, ?, ?)', [shared.id, bob.user.id, 'member', Date.now()]);
  await db.run('INSERT INTO ugrants (id, owner, agent, to_user, level, created) VALUES (?, ?, ?, ?, ?, ?)', ['g-del', ana.user.id, '*', bob.user.id, 'read', Date.now()]);

  assert.equal((await post('account/delete', { confirm: 'someone' }, ana.token)).status, 400);
  const stuck = await post('account/delete', { confirm: '@delana' }, ana.token);
  assert.equal(stuck.status, 400);
  assert.match(stuck.error, /last owner of Shared Del/);
  assert.ok(await db.get('SELECT 1 AS x FROM users WHERE id = ?', [ana.user.id]));

  assert.equal((await post('org/role', { org: shared.id, user: bob.user.id, role: 'owner' }, ana.token)).status, 200);
  assert.equal((await post('account/delete', { confirm: 'DelAna' }, ana.token)).status, 200);
  for (const [sql, args] of [
    ['SELECT 1 AS x FROM users WHERE id = ?', [ana.user.id]],
    ['SELECT 1 AS x FROM identities WHERE user = ?', [ana.user.id]],
    ['SELECT 1 AS x FROM tokens WHERE user = ?', [ana.user.id]],
    ['SELECT 1 AS x FROM ugrants WHERE owner = ? OR to_user = ?', [ana.user.id, ana.user.id]],
    ['SELECT 1 AS x FROM org_members WHERE user = ?', [ana.user.id]],
    ['SELECT 1 AS x FROM orgs WHERE id = ?', [solo.id]],
    ['SELECT 1 AS x FROM teams WHERE org = ?', [solo.id]],
  ]) assert.equal(await db.get(sql, args), undefined, sql);
  assert.ok(await db.get('SELECT 1 AS x FROM orgs WHERE id = ?', [shared.id]));
  assert.equal(await roleOf(shared.id, bob.user), 'owner');
  assert.equal((await post('me', {}, ana.token)).status, 401);
});

test('picture: admins set a small raster image or take it away; members and other formats are refused', async () => {
  const boss = await person('picboss', 'picboss@pic.test'), mate = await person('picmate', 'picmate@pic.test');
  const org = (await post('org/create', { name: 'Pic Co' }, boss.token)).org;
  const inv = (await post('org/invite', { org: org.id }, boss.token)).invite;
  assert.equal((await post('invite/accept', { id: inv.id }, mate.token)).status, 200);
  const png = `data:image/png;base64,${Buffer.from('not really a png').toString('base64')}`;
  assert.equal((await post('org/picture', { org: org.id, picture: png }, mate.token)).status, 403);
  assert.equal((await post('org/picture', { org: org.id, picture: 'data:image/svg+xml;base64,AAAA' }, boss.token)).status, 400);
  assert.equal((await post('org/picture', { org: org.id, picture: 'https://example.com/a.png' }, boss.token)).status, 400);
  assert.equal((await post('org/picture', { org: org.id, picture: `data:image/png;base64,${'A'.repeat(130_000)}` }, boss.token)).status, 400);
  assert.equal((await post('org/picture', { org: org.id, picture: png }, boss.token)).status, 200);
  assert.equal((await post('me', {}, mate.token)).orgs.find((o) => o.id === org.id).picture, png);
  assert.equal((await post('org/picture', { org: org.id, picture: null }, boss.token)).status, 200);
  assert.equal((await post('me', {}, mate.token)).orgs.find((o) => o.id === org.id).picture, undefined);
});

test('your own verified address is proof of a domain: no DNS, one step makes the organization, colleagues join', async () => {
  const mate = await person('acme-mate', 'mate@acme-co.test');
  const boss = await person('acme-boss', 'boss@acme-co.test');
  const loose = await person('acme-loose', 'loose@acme-co.test', { verified: false });
  assert.deepEqual((await post('me', {}, boss.token)).domains, ['acme-co.test']);
  assert.deepEqual((await post('me', {}, loose.token)).domains, []);
  assert.equal((await post('org/create', { domain: 'acme-co.test' }, loose.token)).status, 403);
  assert.equal((await post('org/create', { domain: 'gmail.com' }, boss.token)).status, 400);
  const made = await post('org/create', { domain: 'acme-co.test' }, boss.token);
  assert.equal(made.status, 200);
  assert.equal(made.org.name, 'Acme-co');
  assert.equal(await roleOf(made.org.id, boss.user), 'owner');
  assert.equal(await roleOf(made.org.id, mate.user), 'member');
  assert.equal(await roleOf(made.org.id, loose.user), undefined);
  assert.deepEqual((await post('me', {}, mate.token)).domains, []);
  assert.equal((await post('org/create', { domain: 'acme-co.test' }, mate.token)).status, 409);
  // adding the domain of your own address to an organization you run verifies at once; anyone else's still needs DNS
  const zoe = await person('zoe', 'zoe@zoe-co.test');
  const org = (await post('org/create', { name: 'Zoe Co' }, zoe.token)).org;
  assert.equal((await post('org/domain/add', { org: org.id, domain: 'zoe-co.test' }, zoe.token)).verified, true);
  const far = await post('org/domain/add', { org: org.id, domain: 'far-away.test' }, zoe.token);
  assert.equal(far.verified, false);
  assert.match(far.txt, /^mesh-verify=/);
  assert.equal((await post('org/domain/verify', { org: org.id, domain: 'far-away.test' }, zoe.token)).status, 400);
});
