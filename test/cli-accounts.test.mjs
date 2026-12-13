// The command line in accounts mode: sign in with the device flow, organizations, teams, trust, sharing to a team.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHub } from '../hub.mjs';
import { startFake } from './fake-oauth.mjs';
import { upsertUser, newSession } from '../accounts.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(HERE, '..', 'cli.mjs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mesh-cli-acc-'));
const claudeHome = path.join(tmp, 'claude');
const project = path.join(tmp, 'work', 'billing');
const fakeLog = path.join(tmp, 'fake.jsonl');
const SESSION = '99999999-2222-4333-8444-555555555555';
const transcript = path.join(claudeHome, 'projects', project.replace(/[^a-zA-Z0-9]/g, '-'), `${SESSION}.jsonl`);
fs.mkdirSync(path.dirname(transcript), { recursive: true });
fs.mkdirSync(project, { recursive: true });
fs.writeFileSync(transcript, `${JSON.stringify({ type: 'user', message: { content: 'Build the invoice export' }, timestamp: new Date().toISOString() })}\n`);

let hub, idp, url;
const home = (who) => path.join(tmp, who);
const env = (who, extra = {}) => ({
  ...process.env, MESH_HOME: home(who), MESH_CLAUDE_HOME: claudeHome, MESH_CLAUDE: path.join(HERE, 'fake-claude.mjs'), MESH_FAKE_LOG: fakeLog,
  MESH_NO_BROWSER: '1', MESH_LOGIN_POLL_MS: '150', CLAUDE_CODE_SESSION_ID: '', CODEX_THREAD_ID: '', ...extra,
});
const start = (who, args, extra) => {
  const p = spawn(process.execPath, [CLI, ...args], { env: env(who, extra), cwd: project });
  const r = { out: '', err: '' };
  p.stdout.on('data', (d) => { r.out += d; });
  p.stderr.on('data', (d) => { r.err += d; });
  r.done = new Promise((res) => p.on('close', (code) => res({ code, out: r.out.trim(), err: r.err.trim() })));
  return r;
};
const mesh = (who, args, extra) => start(who, args, extra).done;
const until = async (fn, ms = 15_000) => {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 100)); }
};
const token = (who) => JSON.parse(fs.readFileSync(path.join(home(who), 'config.json'), 'utf8')).token;

// sign in the way a person does: the CLI prints a code, a signed-in browser approves it
async function login(who, login) {
  const u = await upsertUser(hub.db, { provider: 'github', pid: `cli-${login}`, verified: true, login, email: `${login}@cli.test` });
  const cookie = `mesh_session=${await newSession(hub.db, u.id)}`;
  const p = start(who, ['login', '--hub', url]);
  const code = await until(() => /enter (\S+)/.exec(p.out)?.[1]);
  const r = await fetch(`${url}/v1/device/approve`, { method: 'POST', headers: { 'content-type': 'application/json', cookie, origin: url }, body: JSON.stringify({ user_code: code }) });
  assert.equal(r.status, 200);
  return { ...(await p.done), userCode: code };
}

before(async () => {
  idp = await startFake({});
  hub = createHub({ db: ':memory:', secret: 'test', providers: idp.providers });
  await new Promise((r) => hub.server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${hub.server.address().port}`;
  await hub.ready();
});
after(async () => {
  for (const who of ['ana', 'kaan']) { try { process.kill(Number(fs.readFileSync(path.join(home(who), 'daemon.pid'), 'utf8')), 'SIGTERM'); } catch {} }
  hub.server.closeAllConnections();
  await new Promise((r) => hub.server.close(r));
  await idp.close();
});

test('mesh whoami before signing in says so', async () => {
  const r = await mesh('ana', ['whoami']);
  assert.match(r.out + r.err, /not signed in/i);
});

test('mesh login: prints the code, saves the token without printing it, starts the worker', async () => {
  const r = await login('ana', 'ana');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, new RegExp(`Open ${url}/device and enter ${r.userCode}`));
  assert.match(r.out, /Signed in as @ana/);
  const file = path.join(home('ana'), 'config.json');
  const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.match(cfg.token, /^mt_/);
  assert.equal(cfg.hub, url);
  assert.equal(cfg.user.handle, 'ana');
  assert.ok(cfg.tokenId);
  assert.doesNotMatch(r.out + r.err, new RegExp(cfg.token));
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.match((await mesh('ana', ['whoami'])).out, /@ana/);
});

test('mesh login again on the same machine replaces its sign-in: the machine is listed once', async () => {
  const before = token('ana');
  const r = await login('ana', 'ana');
  assert.equal(r.code, 0, r.err);
  assert.notEqual(token('ana'), before);
  const u = await hub.db.get("SELECT id FROM users WHERE handle = 'ana'");
  assert.equal((await hub.db.all('SELECT id FROM tokens WHERE user = ?', [u.id])).length, 1);
  assert.match((await mesh('ana', ['whoami'])).out, /@ana/);
});

test('organizations and teams: create, current org, domains, invites', async () => {
  assert.match((await mesh('ana', ['orgs'])).out, /no organizations/i);
  const made = await mesh('ana', ['org', 'create', 'Acme']);
  assert.equal(made.code, 0, made.err);
  assert.match(made.out, /Acme/);
  assert.match((await mesh('ana', ['orgs'])).out, /acme.*owner/);
  const t = await mesh('ana', ['team', 'create', 'Billing']);
  assert.equal(t.code, 0, t.err);
  assert.match((await mesh('ana', ['teams'])).out, /acme\/Billing/);
  const d = await mesh('ana', ['org', 'domain', 'add', 'acme-corp.example']);
  assert.match(d.out, /mesh-verify=/);
  const inv = await mesh('ana', ['org', 'invite']);
  assert.match(inv.out, /\/app\?invite=/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(home('ana'), 'config.json'), 'utf8')).org, 'acme', 'the only org is current');
  const other = await mesh('ana', ['team', 'create', 'Other', '--org', 'nope']);
  assert.notEqual(other.code, 0);
});

test('a second person joins the org, is added to the team, and trust works', async () => {
  const r = await login('kaan', 'kaan');
  assert.equal(r.code, 0, r.err);
  const inv = await mesh('ana', ['org', 'invite']);
  const link = /(\S*\/app\?invite=\S+)/.exec(inv.out)[1];
  const j = await mesh('kaan', ['org', 'join', link]);
  assert.equal(j.code, 0, j.err);
  assert.match(j.out, /Acme/);
  const add = await mesh('ana', ['team', 'add', 'Billing', '@kaan']);
  assert.equal(add.code, 0, add.err);
  assert.match((await mesh('kaan', ['teams'])).out, /acme\/Billing/);
  const q = await mesh('ana', ['trust', '@kaan']);
  assert.equal(q.code, 0, q.err);
  const list = await mesh('kaan', ['trusted']);
  const id = /(\S+)\s+from @ana/.exec(list.out)?.[1];
  assert.ok(id, list.out);
  assert.equal((await mesh('kaan', ['trust', 'accept', id])).code, 0);
  assert.match((await mesh('ana', ['trusted'])).out, /@kaan/);
});

test('share to a team, grant, and a teammate asks it', async () => {
  const x = { CLAUDE_CODE_SESSION_ID: SESSION, CLAUDECODE: '1' };
  await mesh('ana', ['approve', '--always']);
  const r = await mesh('ana', ['share', '--name', 'billing', '--summary', 'invoice export', '--team', 'Billing', '--transcript', transcript], x);
  assert.equal(r.code, 0, r.err);
  const saved = JSON.parse(fs.readFileSync(path.join(home('ana'), 'shares.json'), 'utf8'))[0];
  const billing = await hub.db.get("SELECT id FROM teams WHERE name = 'Billing'");
  assert.deepEqual([saved.teams, saved.teamNames], [[billing.id], ['Billing']]); // the id is what is published
  assert.match(r.out, /with Billing/);
  const bad = await mesh('ana', ['share', '--name', 'billing', '--team', 'Nope', '--transcript', transcript], x);
  assert.notEqual(bad.code, 0);
  assert.match(bad.err, /Nope/);
  await until(async () => /billing@ana/.test((await mesh('kaan', ['agents'])).out));
  const g = await mesh('ana', ['grant', 'billing', '@kaan', '--level', 'ask']);
  assert.match(g.out, /@kaan can now ask billing/);
  const people = await mesh('kaan', ['people']);
  assert.match(people.out, /@ana.*Billing.*trusted/);
  const a = await mesh('kaan', ['ask', 'billing@ana', 'which format?', '--wait', '20']);
  assert.equal(a.code, 0, a.err);
  assert.match(a.out, /ANSWER to "which format\?"/);
  const o = await mesh('ana', ['open', 'ask', '--team', 'Billing']);
  assert.equal(o.code, 0, o.err);
  assert.match((await mesh('ana', ['open'])).out, /Billing/);
});

test('mesh leave in accounts mode wants a team', async () => {
  const r = await mesh('kaan', ['leave']);
  assert.notEqual(r.code, 0);
  assert.match(r.err, /mesh team leave/);
});

test('mesh logout revokes the token and signs out', async () => {
  const t = token('kaan');
  assert.equal((await mesh('kaan', ['logout'])).code, 0);
  const cfg = JSON.parse(fs.readFileSync(path.join(home('kaan'), 'config.json'), 'utf8'));
  assert.equal(cfg.token, undefined);
  assert.equal(cfg.user, undefined);
  const me = await fetch(`${url}/v1/me`, { method: 'POST', headers: { authorization: `Bearer ${t}` } });
  assert.equal(me.status, 401, 'the hub no longer knows the token');
  assert.match((await mesh('kaan', ['whoami'])).out + (await mesh('kaan', ['whoami'])).err, /not signed in/i);
});
