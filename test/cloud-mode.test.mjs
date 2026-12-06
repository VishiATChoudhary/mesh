// The Mesh on Synapse accounts: a real Synapse Cloud process issues the tokens, trusted people decide who
// may be granted, grants decide what each agent can read or ask, and ending trust ends access.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHub } from '../hub.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(HERE, '..', 'cli.mjs');
const CLOUD_DIR = path.join(HERE, '..', '..', 'cloud');
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mesh-cloud-')));
const claudeHome = path.join(tmp, 'claude'), project = path.join(tmp, 'work', 'refunds');
const PARENT = '22222222-3333-4444-8555-666666666666', SELF = '33333333-4444-4555-8666-777777777777';
const BOBS = '44444444-5555-4666-8777-888888888888', EVES = '55555555-6666-4777-8888-999999999999';
const fakeLog = path.join(tmp, 'fake.jsonl');
for (const id of [PARENT, SELF, BOBS]) {
  const f = path.join(claudeHome, 'projects', project.replace(/[^a-zA-Z0-9]/g, '-'), `${id}.jsonl`);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, `${JSON.stringify({ type: 'user', message: { content: 'Ship refund webhooks' } })}\n${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Webhooks verify the Stripe signature first.' }] } })}\n`);
}
fs.mkdirSync(project, { recursive: true });

let cloudProc, cloudUrl, hub, hubUrl;
const users = {};
const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });
const api = async (route, { token, method = 'POST', body } = {}) => {
  const r = await fetch(cloudUrl + route, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
};
const home = (who) => path.join(tmp, who);
const env = (who, extra = {}) => ({
  ...process.env, MESH_HOME: home(who), MESH_SYNAPSE_ACCOUNT: path.join(home(who), 'account.json'), MESH_CLAUDE_HOME: claudeHome,
  MESH_CLAUDE: path.join(HERE, 'fake-claude.mjs'), MESH_FAKE_LOG: fakeLog, MESH_TICK_MS: '400', CLAUDE_CODE_SESSION_ID: '', CODEX_THREAD_ID: '', SYNAPSE_CLOUD: '', ...extra,
});
const mesh = (who, args, extra) => new Promise((resolve) => {
  const p = spawn(process.execPath, [CLI, ...args], { env: env(who, extra), cwd: project });
  let out = '', err = '';
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; });
  p.on('close', (code) => resolve({ code, out: out.trim(), err: err.trim() }));
});

before(async () => {
  const port = await freePort(), hubPort = await freePort();
  cloudUrl = `http://127.0.0.1:${port}`;
  hubUrl = `http://127.0.0.1:${hubPort}`;
  cloudProc = spawn(process.execPath, ['server.mjs'], { cwd: CLOUD_DIR, stdio: 'ignore', env: {
    ...process.env, PORT: String(port), PUBLIC_URL: cloudUrl, CLOUD_DATA: path.join(tmp, 'cloud'), CLOUD_SECRET: 'test', CLOUD_DEV_MAIL: '1', CLOUD_IP_LIMIT_SCALE: '50', MESH_HUB_URL: hubUrl,
  } });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(`${cloudUrl}/health`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const { publicKey } = await api('/v1/mesh/key', { method: 'GET' });
  hub = createHub({ db: ':memory:', cloudKey: publicKey });
  await new Promise((r) => hub.server.listen(hubPort, '127.0.0.1', r));
  for (const [who, name] of [['alice', 'Alice'], ['bob', 'Bob'], ['eve', 'Eve']]) {
    const s = await api('/v1/auth/signup', { body: { email: `${who}@example.com`, name, password: 'correct horse battery', client: 'app' } });
    assert.ok(s.token, JSON.stringify(s));
    users[who] = s;
    fs.mkdirSync(home(who), { recursive: true });
    fs.writeFileSync(path.join(home(who), 'account.json'), JSON.stringify({ cloud: cloudUrl, token: s.token, user: s.user }));
  }
});
after(async () => {
  for (const who of ['alice', 'bob', 'eve']) { try { process.kill(Number(fs.readFileSync(path.join(home(who), 'daemon.pid'), 'utf8')), 'SIGTERM'); } catch {} }
  hub.server.closeAllConnections(); await new Promise((r) => hub.server.close(r));
  cloudProc.kill();
});

const trust = (a, b) => api('/v1/trusted', { token: users[a].token, body: { who: `@${users[b].user.handle}` } });

test('login uses the Synapse account; grants need trust both ways', async () => {
  for (const who of ['alice', 'bob', 'eve']) assert.match((await mesh(who, ['login', '--hub', hubUrl])).out, /On the Mesh as @/);
  await trust('alice', 'bob');
  const one = await mesh('alice', ['share', '--session', PARENT, '--kind', 'claude', '--name', 'refunds']);
  assert.match(one.out, /Nobody can see it until you grant access/);
  const early = await mesh('alice', ['grant', 'refunds', `@${users.bob.user.handle}`]);
  assert.match(early.err, /need to trust each other first/);
  await trust('bob', 'alice');
  assert.match((await mesh('alice', ['people'])).out, new RegExp(`⇄ @${users.bob.user.handle}`));
});

test('nothing is reachable until granted; read lets you read, not ask', async () => {
  // people who trust each other see each other's shared agents by name only, so they know what to ask for
  const seen = await mesh('bob', ['agents']);
  assert.match(seen.out, /refunds@\w+.*not shared with you/);
  assert.doesNotMatch(seen.out, /Stripe|Ship refund/);
  assert.match((await mesh('bob', ['read', 'refunds'])).err, /not shared with you yet: ask for access with `mesh request @/);
  const g = await mesh('alice', ['grant', 'refunds', `@${users.bob.user.handle}`]);
  assert.match(g.out, /can now read refunds/);
  // bob's token predates the grant: the client refreshes it on the first refusal, so the grant works at once
  const agents = await mesh('bob', ['agents']);
  assert.match(agents.out, new RegExp(`refunds@${users.alice.user.handle}.*you can read`));
  assert.match((await mesh('bob', ['read', 'refunds'])).out, /verify the Stripe signature/);
  const ask = await mesh('bob', ['ask', 'refunds', 'does it verify signatures?', '--wait', '5']);
  assert.match(ask.err, /can read refunds@\w+ but not ask it/);
  assert.equal((await mesh('eve', ['agents'])).out, 'No agents are shared with you yet.', 'a stranger sees nothing');
});

test('ask: the shadow answers and the owner sees it in Activity', async () => {
  await mesh('alice', ['grant', 'refunds', `@${users.bob.user.handle}`, '--level', 'ask']);
  const ask = await mesh('bob', ['ask', 'refunds', 'does it verify signatures?', '--wait', '20']);
  assert.match(ask.out, /answered/, ask.err);
  assert.match(ask.out, /ANSWER to "does it verify signatures\?"/);
  const act = await mesh('alice', ['activity']);
  assert.match(act.out, /refunds ← /);
  assert.match(act.out, /Q: does it verify signatures\?/);
});

test('an agent that shares itself waits for its owner', async () => {
  const r = await mesh('alice', ['share', '--name', 'ledger'], { CLAUDE_CODE_SESSION_ID: SELF });
  assert.match(r.out, /Nothing is shared until they do/);
  await mesh('alice', ['grant', '--all', `@${users.bob.user.handle}`]);
  assert.doesNotMatch((await mesh('bob', ['agents'])).out, /ledger/);
  assert.match((await mesh('alice', ['approve', 'ledger'])).out, /ledger is on the Mesh/);
  assert.match((await mesh('bob', ['agents'])).out, /ledger@/);
});

test('the console shows state and refuses cross-site changes', async () => {
  process.env.MESH_HOME = home('alice');
  process.env.MESH_SYNAPSE_ACCOUNT = path.join(home('alice'), 'account.json');
  const { serve } = await import('../ui.mjs');
  const server = await serve(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const st = await (await fetch(`${base}/api/state`)).json();
  assert.deepEqual(st.shares.map((s) => s.name).sort(), ['ledger', 'refunds']);
  assert.ok(st.grants.given.length >= 2);
  assert.ok(st.activity.length >= 1);
  assert.match(await (await fetch(base)).text(), /Synapse Mesh/);
  assert.equal((await fetch(`${base}/api/off`, { method: 'POST' })).status, 403);
  server.close();
});

const until = async (fn, ms = 20_000) => {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return v; await new Promise((r) => setTimeout(r, 250)); }
};

test('request: ask a trusted person for context; once granted the question is asked and answered', async () => {
  await trust('bob', 'eve'); await trust('eve', 'bob');
  assert.match((await mesh('bob', ['share', '--session', BOBS, '--kind', 'claude', '--name', 'payments'])).out, /Sharing this session as payments/);
  assert.match((await mesh('eve', ['agents', `@${users.bob.user.handle}`])).out, /payments@\w+.*not shared with you/);
  const req = await mesh('eve', ['request', `@${users.bob.user.handle}`, 'Do payment webhooks verify the Stripe signature?', '--agent', 'payments'], { CLAUDE_CODE_SESSION_ID: EVES });
  assert.match(req.out, /request mr_/, req.err);
  const id = req.out.match(/request (mr_[\w-]+)/)[1];
  // bob's agents hear about it on their next prompt (any session), without anything sent to a chat
  const note = await until(async () => { const r = await mesh('bob', ['inbox'], { CLAUDE_CODE_SESSION_ID: 'bob-other-session' }); return /asks for context/.test(r.out) && r.out; });
  assert.match(note, /Do payment webhooks verify/);
  assert.match(note, new RegExp(`mesh accept ${id}`));
  assert.match((await mesh('bob', ['requests'])).out, new RegExp(`${id}.*@${users.eve.user.handle} wants to ask payments`));
  assert.match((await mesh('bob', ['accept', id])).out, /can now ask payments/);
  // eve's worker sees the grant and asks the question; bob's worker has payments' background copy answer it
  const got = await until(async () => { const r = await mesh('eve', ['inbox', '--peek'], { CLAUDE_CODE_SESSION_ID: EVES }); return /answered "Do payment webhooks/.test(r.out) && r.out; }, 30_000);
  assert.ok(got, 'the answer reached the session that asked');
  assert.match(got, /granted your request: payments@/);
  assert.match((await mesh('bob', ['activity'])).out, /payments ← .*Q: Do payment webhooks/s);
  // a decline is told back, and nothing is shared
  const second = await mesh('eve', ['request', `@${users.bob.user.handle}`, 'And the refund flow?'], { CLAUDE_CODE_SESSION_ID: EVES });
  const id2 = second.out.match(/request (mr_[\w-]+)/)[1];
  assert.match((await mesh('bob', ['decline', id2])).out, /Declined/);
  assert.match((await mesh('eve', ['requests'])).out, new RegExp(`${id2}.*declined`));
});

test('standing access: everyone trusted both ways can ask, until it is turned off', async () => {
  assert.match((await mesh('alice', ['agents', `@${users.bob.user.handle}`])).out, /payments@\w+.*not shared with you/);
  assert.match((await mesh('bob', ['open', 'ask'])).out, /can now ask all your shared agents/);
  assert.match((await mesh('alice', ['agents', `@${users.bob.user.handle}`])).out, /payments@\w+.*you can ask/);
  assert.match((await mesh('bob', ['open', 'off'])).out, /Standing access ended/);
  await new Promise((r) => setTimeout(r, 300));
  assert.match((await mesh('alice', ['agents', `@${users.bob.user.handle}`])).out, /not shared with you/);
});

test('revoking a grant, or ending trust, ends access at once', async () => {
  const { given } = await api('/v1/mesh/grants', { method: 'GET', token: users.alice.token });
  const askGrant = given.find((g) => g.level === 'ask');
  const old = JSON.parse(fs.readFileSync(path.join(home('bob'), 'token.json'), 'utf8')).token; // still has ask, 5 min to live
  assert.match((await mesh('alice', ['revoke', askGrant.id])).out, /Revoked/);
  await new Promise((r) => setTimeout(r, 300)); // the notice is fire-and-forget
  const stale = await fetch(`${hubUrl}/v1/agents`, { method: 'POST', headers: { authorization: `Bearer ${old}` }, body: '{}' });
  assert.equal(stale.status, 401, 'a token from before the revocation is refused by the hub');
  assert.match((await mesh('bob', ['ask', 'refunds', 'still?', '--wait', '5'])).err, /not ask it/);
  const mine = (await api('/v1/trusted', { method: 'GET', token: users.alice.token })).trusted.find((p) => p.handle === users.bob.user.handle);
  await api(`/v1/trusted/${mine.id}`, { method: 'DELETE', token: users.alice.token });
  await new Promise((r) => setTimeout(r, 300));
  const left = (await mesh('bob', ['agents'])).out;
  assert.doesNotMatch(left, /refunds@/, 'no longer trusted: not even the name shows');
  assert.match(left, /payments@\w+.*yours/);
});
