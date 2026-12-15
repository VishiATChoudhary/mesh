// The emails people get: an invite to an organization, the first time a session is shared with them, and a request
// for their context. A change of level later sends nothing, and a mail service that fails never fails the action.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHub } from '../hub.mjs';
import { upsertUser, newToken } from '../accounts.mjs';
import { orgInviteMail, shareMail, requestMail } from '../mail.mjs';

const fake = { id: 'x', secret: 'y', authorize: 'http://x/a', token: 'http://x/t', api: 'http://x/api', userinfo: 'http://x/u' };
let hub, db, url, mails = [], broken = false;
const post = async (route, body, token) => {
  const r = await fetch(`${url}/v1/${route}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body || {}) });
  return { ...(await r.json()), status: r.status };
};
const ok = (r) => { assert.equal(r.status, 200, JSON.stringify(r)); return r; };
let n = 900;
async function person(login) {
  const user = await upsertUser(db, { provider: 'github', pid: ++n, email: `${login}@${login}.test`, verified: true, name: login, login });
  return { user, token: await newToken(db, user.id, 'test'), handle: user.handle };
}

before(async () => {
  hub = createHub({ db: ':memory:', secret: 'test', providers: { github: fake, email: { send: async (to, subject, text, html) => {
    if (broken) throw new Error('mail service down');
    mails.push({ to, subject, text, html });
  } } } });
  await new Promise((r) => hub.server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${hub.server.address().port}`;
  await hub.ready();
  db = hub.db;
});
after(async () => { hub.server.closeAllConnections(); await new Promise((r) => hub.server.close(r)); });

test('invites, first shares and requests are emailed; level changes are not; a failed email fails nothing', async () => {
  const ana = await person('anamail'), kaan = await person('kaanmail');
  const org = ok(await post('org/create', { name: 'Acme' }, ana.token)).org;
  const team = ok(await post('team/create', { org: org.id, name: 'Platform' }, ana.token)).team;

  // an invite for an email address reaches that address, branded, with the accept link
  const inv = ok(await post('org/invite', { org: org.id, team: team.id, for: 'new@person.test' }, ana.token)).invite;
  assert.equal(inv.mailed, true);
  assert.equal(mails.length, 1);
  assert.equal(mails[0].to, 'new@person.test');
  assert.match(mails[0].subject, /anamail invited you to Acme on Mesh/);
  assert.ok(mails[0].html.includes(inv.url.replace(/&/g, '&amp;')) && mails[0].text.includes(inv.url));
  assert.match(mails[0].html, /Platform/);

  // a GitHub handle: emailed at the address that person signed in with; a link invite: nobody to email
  const gh = ok(await post('org/invite', { org: org.id, for: `@${kaan.handle}` }, ana.token)).invite;
  assert.equal(gh.mailed, true);
  assert.equal(mails.at(-1).to, 'kaanmail@kaanmail.test');
  ok(await post('invite/accept', { id: gh.id }, kaan.token));
  const link = ok(await post('org/invite', { org: org.id }, ana.token)).invite;
  assert.equal(link.mailed, undefined);
  assert.equal(mails.length, 2);

  // the first share emails them; moving the level later does not
  ok(await post('publish', { agents: [{ local: 's1', name: 'api-gateway', kind: 'claude', project: 'p', teams: null }] }, ana.token));
  const g = ok(await post('grant', { to: `@${kaan.handle}`, agent: 's1', level: 'ask' }, ana.token));
  assert.equal(g.mailed, true);
  assert.equal(mails.length, 3);
  assert.match(mails[2].subject, /shared api-gateway with you/);
  assert.match(mails[2].html, /Claude Code/);
  assert.equal(ok(await post('grant', { to: `@${kaan.handle}`, agent: 's1', level: 'read' }, ana.token)).mailed, undefined);
  assert.equal(mails.length, 3);

  // a request for context reaches the person asked, with the question
  const rq = ok(await post('request', { to: `@${ana.handle}`, about: 'how do <the> migrations work?' }, kaan.token));
  assert.equal(rq.mailed, true);
  assert.equal(mails[3].to, 'anamail@anamail.test');
  assert.ok(mails[3].html.includes('how do &lt;the&gt; migrations work?'), 'the question is escaped');

  // the mail service is down: the invite still exists, it just says no email went out
  broken = true;
  const down = ok(await post('org/invite', { org: org.id, for: 'other@person.test' }, ana.token)).invite;
  assert.equal(down.mailed, false);
  assert.ok(down.url);
});

test('every template has a subject, text and html, and escapes what people typed', () => {
  const o = { origin: 'https://m.test', from: '<b>Eve</b>', to: 'x@y.test' };
  for (const m of [orgInviteMail({ ...o, org: 'A&B', url: 'https://m.test/app?invite=1' }), shareMail({ ...o, handle: 'eve', agent: 'x' }), shareMail({ ...o, handle: 'eve', agent: null }), requestMail({ ...o, question: 'q' })]) {
    assert.ok(m.subject && m.text && m.html.startsWith('<!doctype html>'));
    assert.ok(!m.html.includes('<b>Eve</b>'), 'names are escaped');
    assert.ok(m.html.includes('https://m.test/img/mark.png'));
  }
});
