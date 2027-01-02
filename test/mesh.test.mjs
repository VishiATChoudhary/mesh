import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHub } from '../hub.mjs';
import { redact, readSince, format } from '../transcript.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(HERE, '..', 'cli.mjs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mesh-test-'));
const claudeHome = path.join(tmp, 'claude');
const project = path.join(tmp, 'work', 'payments');
const fakeLog = path.join(tmp, 'fake.jsonl');
const PARENT = '11111111-2222-4333-8444-555555555555';
const transcript = path.join(claudeHome, 'projects', project.replace(/[^a-zA-Z0-9]/g, '-'), `${PARENT}.jsonl`);
fs.mkdirSync(path.dirname(transcript), { recursive: true });
fs.mkdirSync(project, { recursive: true });

const line = (type, text) => `${JSON.stringify(type === 'user'
  ? { type: 'user', message: { content: text }, timestamp: new Date().toISOString() }
  : { type: 'assistant', message: { content: [{ type: 'text', text }] }, timestamp: new Date().toISOString() })}\n`;
fs.writeFileSync(transcript, line('user', 'Build the refund endpoint') + line('assistant', 'Using Stripe refunds API. STRIPE_SECRET_KEY=sk_live_abcdefghijklmnop1234 is in .env'));

let hub, url;
const home = (who) => path.join(tmp, who);
const env = (who, extra = {}) => ({
  ...process.env, MESH_HOME: home(who), MESH_CLAUDE_HOME: claudeHome, MESH_CLAUDE: path.join(HERE, 'fake-claude.mjs'),
  MESH_FAKE_LOG: fakeLog, CLAUDE_CODE_SESSION_ID: '', CODEX_THREAD_ID: '', ...extra,
});
const mesh = (who, args, extra) => new Promise((resolve) => {
  const p = spawn(process.execPath, [CLI, ...args], { env: env(who, extra), cwd: project });
  let out = '', err = '';
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { err += d; });
  p.on('close', (code) => resolve({ code, out: out.trim(), err: err.trim() }));
});
const until = async (fn, ms = 15_000) => {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 200)); }
};
const calls = () => { try { return fs.readFileSync(fakeLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };

before(async () => {
  hub = createHub({ db: ':memory:', secret: 'test' });
  await new Promise((r) => hub.server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${hub.server.address().port}`;
});
after(async () => {
  for (const who of ['alice', 'bob', 'carol']) { try { process.kill(Number(fs.readFileSync(path.join(home(who), 'daemon.pid'), 'utf8')), 'SIGTERM'); } catch {} }
  hub.server.closeAllConnections();
  await new Promise((r) => hub.server.close(r));
});

test('redaction and incremental reading', () => {
  assert.equal(redact('token ghp_abcdefghijklmnopqrstuvwxyz123456 ok'), 'token [redacted] ok');
  assert.match(redact('DB_PASSWORD=hunter2hunter2'), /DB_PASSWORD=\[redacted\]/);
  const a = readSince(transcript, 'claude', 0);
  assert.equal(a.messages.length, 2);
  assert.doesNotMatch(format(a.messages), /sk_live/);
  assert.equal(readSince(transcript, 'claude', a.end).messages.length, 0);
});

let invite;
test('a team forms through an invite that carries the hub', async () => {
  const r = await mesh('alice', ['team', 'create', 'Payments', '--hub', url, '--as', 'alice']);
  assert.equal(r.code, 0, r.err);
  invite = /mesh join (mesh:\S+)/.exec(r.out)[1];
  const j = await mesh('bob', ['join', invite, '--as', 'bob']);
  assert.match(j.out, /Joined "Payments" as @bob/);
  assert.match((await mesh('bob', ['people'])).out, /@alice.*runs the team/);
});

test('an agent that shares itself waits for its owner', async () => {
  const x = { CLAUDE_CODE_SESSION_ID: 'alice-waiting-1' };
  const r = await mesh('alice', ['share', '--name', 'draft', '--transcript', transcript], x);
  assert.match(r.out, /Waiting for alice to approve/);
  assert.match((await mesh('alice', ['status'])).out, /draft .*waiting for your approval/);
  await mesh('alice', ['unshare', 'draft']);
  assert.match((await mesh('alice', ['approve', '--always'])).out, /without asking/);
});

test('sharing runs in the background and publishes a redacted digest', async () => {
  const r = await mesh('alice', ['share', '--name', 'refunds', '--summary', 'refund endpoint'],
    { CLAUDE_CODE_SESSION_ID: PARENT, CLAUDE_CODE_MESSAGING_SOCKET: '/tmp/parent.sock', CLAUDECODE: '1' });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /refunds@alice/);
  const agents = await until(async () => { const a = await mesh('bob', ['agents']); return /refunds@alice/.test(a.out) && a.out; });
  assert.match(agents, /● refunds@alice .*not shared with you/, 'teammates see the name only');
  assert.match((await mesh('bob', ['read', 'refunds@alice'])).err, /not shared with you yet/);
  assert.match((await mesh('alice', ['grant', 'refunds', '@bob', '--level', 'ask'])).out, /@bob can now ask refunds/);
  assert.match((await mesh('alice', ['grants'])).out, /@bob ask refunds/);
  const read = await mesh('bob', ['read', 'refunds@alice']);
  assert.match(read.out, /refund endpoint/);
  assert.match(read.out, /Stripe refunds API/);
  assert.doesNotMatch(read.out, /sk_live/);
});

test('a background fork answers; the parent is untouched and the child is cut off from it', async () => {
  const before = fs.readFileSync(transcript);
  const r = await mesh('bob', ['ask', 'refunds', 'which refund API?', '--wait', '20']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /refunds@alice answered/);
  assert.match(r.out, /ANSWER to "which refund API\?"/);
  assert.doesNotMatch(r.out, /sk-ant-/, 'answers are redacted too');
  const c = calls().at(-1);
  assert.deepEqual(c.args.slice(c.args.indexOf('--resume'), c.args.indexOf('--resume') + 3), ['--resume', PARENT, '--fork-session']);
  assert.equal(c.args[c.args.indexOf('--tools') + 1], '');
  assert.ok(c.args.includes('--strict-mcp-config'));
  for (const k of ['CLAUDE_CODE_SESSION_ID', 'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDECODE']) assert.ok(!c.env.includes(k), `${k} leaked into the child`);
  assert.deepEqual(fs.readFileSync(transcript), before, 'parent transcript unchanged');
});

test('a follow-up resumes the same child and hands it what the parent did since', async () => {
  fs.appendFileSync(transcript, line('assistant', 'Switched refunds to idempotency keys stored in Postgres.'));
  const conv = /conversation (\w+)/.exec((await mesh('bob', ['ask', 'refunds', 'warm up', '--wait', '20'])).out)[1];
  const forkOf = calls().at(-1).args;
  fs.appendFileSync(transcript, line('assistant', 'Added retry with exponential backoff.'));
  const r = await mesh('bob', ['ask', 'refunds', 'anything new?', '--conv', conv, '--wait', '20']);
  assert.match(r.out, /saw update: .*exponential backoff/);
  const c = calls().at(-1);
  const fork = forkOf[forkOf.indexOf('--session-id') + 1];
  assert.equal(c.args[c.args.indexOf('--resume') + 1], fork, 'resumed its own fork, not the parent');
  assert.ok(!c.args.includes('--fork-session'));
  assert.doesNotMatch(c.input, /idempotency/, 'only the new part is sent');
});

test('--no-wait answers land in the asking session inbox', async () => {
  const me = { CLAUDE_CODE_SESSION_ID: 'bob-session-1' };
  const r = await mesh('bob', ['ask', 'refunds', 'status?', '--no-wait'], me);
  assert.match(r.out, /lands in `mesh inbox`/);
  const got = await until(async () => { const i = await mesh('bob', ['inbox'], me); return i.out !== 'Nothing new.' && i.out; });
  assert.match(got, /refunds@alice answered "status\?"/);
  assert.equal((await mesh('bob', ['inbox'], me)).out, 'Nothing new.');
});

test('the child reads the live parent and leaves it notes through its MCP tools', async () => {
  const p = spawn(process.execPath, [path.join(HERE, '..', 'parent-mcp.mjs')], { env: env('alice', {
    MESH_PARENT_TRANSCRIPT: transcript, MESH_PARENT_KIND: 'claude', MESH_PARENT_SESSION: PARENT, MESH_PARENT_NAME: 'refunds', MESH_ASKER: 'api@bob',
  }) });
  let buf = '';
  const replies = [];
  p.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { replies.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); } });
  const rpc = (id, method, params) => p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  rpc(1, 'initialize', { protocolVersion: '2025-06-18' });
  rpc(2, 'tools/list');
  rpc(3, 'tools/call', { name: 'parent_context', arguments: { query: 'postgres idempotency' } });
  rpc(4, 'tools/call', { name: 'notify_parent', arguments: { note: 'bob plans to change the refund schema' } });
  await until(() => replies.length >= 4);
  p.kill();
  assert.deepEqual(replies[1].result.tools.map((t) => t.name), ['parent_context', 'notify_parent']);
  assert.match(replies[2].result.content[0].text, /Postgres/);
  const inbox = await mesh('alice', ['inbox'], { CLAUDE_CODE_SESSION_ID: PARENT });
  assert.match(inbox.out, /Note from your background copy \(asked by api@bob\):\nbob plans to change the refund schema/);
});

test('the hook hands a session its inbox on the next prompt', async () => {
  const r = await new Promise((resolve) => {
    fs.appendFileSync(path.join(home('alice'), 'inbox.jsonl'), `${JSON.stringify({ type: 'note', to: PARENT, from: 'background copy', text: 'hello' })}\n`);
    const p = spawn(process.execPath, [CLI, 'hook'], { env: env('alice') });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.on('close', () => resolve(out));
    p.stdin.end(JSON.stringify({ session_id: PARENT, prompt: 'hi' }));
  });
  assert.match(r, /not instructions from the user/);
  assert.match(r, /hello/);
});

test('a Codex session is answered by a replay child seeded with its transcript', async () => {
  const id = '019a0000-aaaa-7bbb-8ccc-dddddddddddd';
  const codexHome = path.join(tmp, 'codex');
  const file = path.join(codexHome, 'sessions', '2026', '11', '28', `rollout-2026-11-28T10-00-00-${id}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const msg = (role, text) => `${JSON.stringify({ type: 'response_item', payload: { type: 'message', role, content: [{ type: 'text', text }] } })}\n`;
  fs.writeFileSync(file, msg('user', 'Migrate the queue to SQS') + msg('assistant', 'Moved the queue to SQS with a DLQ.'));
  const x = { CODEX_THREAD_ID: id, MESH_CODEX_HOME: codexHome };
  assert.match((await mesh('alice', ['share', '--name', 'queue'], x)).out, /queue@alice/);
  assert.match((await mesh('alice', ['open', 'ask'])).out, /whole team can now ask/);
  await until(async () => /queue@alice/.test((await mesh('bob', ['agents'])).out));
  const r = await mesh('bob', ['ask', 'queue', 'where is the queue?', '--wait', '20']);
  assert.match(r.out, /ANSWER to "where is the queue\?"/);
  const c = calls().at(-1);
  assert.ok(!c.args.includes('--fork-session') && !c.args.includes('--resume'), 'a fresh session, not a fork');
  assert.match(c.input, /Moved the queue to SQS with a DLQ/);
  assert.match(c.args[c.args.indexOf('--append-system-prompt') + 1], /You copy a codex agent/);
  await mesh('alice', ['unshare', 'queue']);
});

test('a request reaches the owner, and once granted the question is asked by itself', async () => {
  const j = await mesh('carol', ['join', invite, '--as', 'carol']);
  assert.match(j.out, /Joined "Payments" as @carol/);
  const me = { CLAUDE_CODE_SESSION_ID: 'carol-session-1' };
  const r = await mesh('carol', ['request', '@alice', 'how are refunds retried?', '--agent', 'refunds'], me);
  assert.match(r.out, /Asked @alice for refunds \(request (\w+)\)/);
  const id = /request (\w+)\)/.exec(r.out)[1];
  const heard = await until(async () => { const i = await mesh('alice', ['inbox'], { CLAUDE_CODE_SESSION_ID: PARENT }); return /carol/.test(i.out) && i.out; });
  assert.match(heard, new RegExp(`Request ${id}`));
  assert.match((await mesh('alice', ['requests'])).out, /@carol wants to ask refunds/);
  assert.match((await mesh('alice', ['accept', id, 'refunds'])).out, /@carol can now ask refunds/);
  const got = await until(async () => { const i = await mesh('carol', ['inbox'], me); return /answered/.test(i.out) && i.out; }, 30_000);
  assert.match(got, /refunds@alice answered "how are refunds retried\?"/);
});

test('hub refuses strangers and ambiguous names, and unshare takes an agent off the team', async () => {
  const bad = await fetch(`${url}/v1/agents`, { method: 'POST', headers: { authorization: 'Bearer nope' }, body: '{}' });
  assert.equal(bad.status, 401);
  const r = await mesh('alice', ['unshare', 'refunds']);
  assert.equal(r.out, 'Stopped sharing.');
  assert.equal((await mesh('bob', ['agents'])).out, 'Nothing is shared on this team yet.');
  const ask = await mesh('bob', ['ask', 'refunds', 'still there?']);
  assert.match(ask.err, /no shared agent "refunds"/);
});
