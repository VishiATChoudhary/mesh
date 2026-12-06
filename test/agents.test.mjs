// Mesh beyond Claude Code: transcripts of OpenCode, Gemini CLI and Antigravity, answering with Codex on a machine
// without Claude Code, asking from a folder whose agent Mesh cannot read, and the skill reaching every agent.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { createHub } from '../hub.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(HERE, '..', 'cli.mjs');
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mesh-agents-')));
const project = path.join(tmp, 'work', 'ledger');
fs.mkdirSync(project, { recursive: true });
const fakeLog = path.join(tmp, 'fake.jsonl');

// ---------------------------------------------------------------- fixtures

// OpenCode 2.x (session_v2 / session_message) and 1.x (session / message / part) in one database, like a real one
const ocDb = path.join(tmp, 'opencode.db');
{
  const db = new DatabaseSync(ocDb);
  db.exec(`CREATE TABLE session_v2 (id TEXT PRIMARY KEY, directory TEXT, parent_id TEXT, time_updated INTEGER);
    CREATE TABLE session_message (id TEXT PRIMARY KEY, session_id TEXT, type TEXT, seq INTEGER, time_created INTEGER, data TEXT);
    CREATE TABLE session (id TEXT PRIMARY KEY, directory TEXT, parent_id TEXT, time_updated INTEGER);
    CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, time_created INTEGER, data TEXT);
    CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT, session_id TEXT, time_created INTEGER, data TEXT);`);
  db.prepare('INSERT INTO session_v2 VALUES (?, ?, NULL, ?)').run('ses_v2', project, 2000);
  const msg = db.prepare('INSERT INTO session_message VALUES (?, ?, ?, ?, ?, ?)');
  msg.run('m1', 'ses_v2', 'user', 1, 1000, JSON.stringify({ text: 'Pick a database for the ledger' }));
  msg.run('m2', 'ses_v2', 'assistant', 2, 1001, JSON.stringify({ content: [{ type: 'text', text: 'Postgres because the ledger needs multi-row transactions.' }, { type: 'tool', name: 'bash', state: { input: { command: 'psql -c "select 1"' } } }] }));
  msg.run('m3', 'ses_v2', 'idle', 3, 1002, JSON.stringify({}));
  db.prepare('INSERT INTO session VALUES (?, ?, NULL, ?)').run('ses_v1', path.join(tmp, 'elsewhere'), 1000);
  db.prepare('INSERT INTO message VALUES (?, ?, ?, ?)').run('a', 'ses_v1', 1, JSON.stringify({ role: 'user' }));
  db.prepare('INSERT INTO part VALUES (?, ?, ?, ?, ?)').run('p', 'a', 'ses_v1', 1, JSON.stringify({ type: 'text', text: 'old style question' }));
  db.close();
}

// Gemini CLI: JSON lines, a message streamed in is written again under the same id
const gemini = path.join(tmp, 'session-2026-12-07T10-00-abcd1234.jsonl');
fs.writeFileSync(gemini, [
  { sessionId: 'abcd1234-0000-4000-8000-000000000000', kind: 'main' },
  { id: 'u1', type: 'user', content: [{ text: '<session_context>\nThis is the Gemini CLI.' }] },
  { id: 'u2', type: 'user', content: [{ text: 'Where do invoices render?' }] },
  { id: 'g1', type: 'gemini', content: 'Looking', toolCalls: [] },
  { $set: { lastUpdated: 'x' } },
  { id: 'g1', type: 'gemini', content: 'Invoices render with Typst.', toolCalls: [{ name: 'read_file', args: { file_path: 'invoice.typ' } }] },
].map((x) => JSON.stringify(x)).join('\n') + '\n');

// Antigravity: SQLite of protobuf steps (14 a prompt, text at 19.2; 15 the model, reply at 20.1)
const varint = (n) => { const b = []; while (n > 127) { b.push((n & 127) | 128); n = Math.floor(n / 128); } b.push(n); return Buffer.from(b); };
const field = (f, v) => { const body = Buffer.isBuffer(v) ? v : Buffer.from(v); return Buffer.concat([varint(f * 8 + 2), varint(body.length), body]); };
const agy = path.join(tmp, 'agy.db');
{
  const db = new DatabaseSync(agy);
  db.exec('CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, metadata BLOB, step_payload BLOB)');
  const ins = db.prepare('INSERT INTO steps VALUES (?, ?, 3, ?, ?)');
  ins.run(0, 14, Buffer.alloc(0), field(19, field(2, 'Which queue do jobs use?')));
  ins.run(1, 9, Buffer.alloc(0), Buffer.alloc(0));
  ins.run(2, 15, Buffer.alloc(0), field(20, Buffer.concat([field(1, 'Redis Streams.'), field(7, Buffer.concat([field(2, 'run_command'), field(3, '{"CommandLine":"redis-cli ping"}')]))])));
  db.close();
}

process.env.MESH_OPENCODE_DB = ocDb;
const T = await import('../transcript.mjs');

test('OpenCode sessions read in both storage versions, and are found by folder or id', () => {
  const v2 = T.readSince(`${ocDb}#ses_v2`, 'opencode', 0);
  assert.equal(v2.messages.length, 2);
  assert.match(v2.messages[1].text, /Postgres because[\s\S]*\[bash: psql/);
  assert.equal(T.readSince(`${ocDb}#ses_v2`, 'opencode', v2.end).messages.length, 0, 'resumes after what it read');
  assert.equal(T.readSince(`${ocDb}#ses_v1`, 'opencode', 0).messages[0].text, 'old style question');
  assert.deepEqual(T.newestSession('opencode', [project]), { sessionId: 'ses_v2', transcript: `${ocDb}#ses_v2` });
  assert.equal(T.locate('opencode', 'ses_v1'), `${ocDb}#ses_v1`);
  assert.equal(T.locate('opencode', 'nope'), null);
  assert.deepEqual(T.currentSession({ OPENCODE_SESSION_ID: 'ses_v2' }), { kind: 'opencode', sessionId: 'ses_v2' });
});

test('an agent started from another agent\'s terminal is told apart by the process tree', () => {
  const both = { CLAUDE_CODE_SESSION_ID: 'outer-claude', CODEX_THREAD_ID: 'inner-codex' };
  assert.equal(T.currentSession(both, () => ({ kind: 'codex' })).sessionId, 'inner-codex');
  assert.equal(T.currentSession(both, () => ({ kind: 'claude' })).sessionId, 'outer-claude');
});

test('Gemini CLI chats read with streamed updates folded in and its own context left out', () => {
  const r = T.readSince(gemini, 'gemini', 0);
  assert.deepEqual(r.messages.map((m) => m.role), ['user', 'assistant']);
  assert.match(r.messages[1].text, /^Invoices render with Typst\.\n\[read_file: invoice\.typ\]$/);
});

test('Antigravity conversations read from their protobuf steps', () => {
  const r = T.readSince(agy, 'antigravity', 0);
  assert.deepEqual(r.messages.map((m) => m.text), ['Which queue do jobs use?', 'Redis Streams.\n[run_command: redis-cli ping]']);
  assert.equal(T.readSince(agy, 'antigravity', r.end).messages.length, 0);
});

// ---------------------------------------------------------------- end to end, with Codex answering

let hub, url;
const home = (who) => path.join(tmp, who);
const env = (who, extra = {}) => ({
  ...process.env, MESH_HOME: home(who), MESH_OPENCODE_DB: ocDb, MESH_ENGINE: 'codex', MESH_CODEX: path.join(HERE, 'fake-codex.mjs'),
  MESH_FAKE_LOG: fakeLog, CLAUDE_CODE_SESSION_ID: '', CODEX_THREAD_ID: '', CODEX_SESSION_ID: '', OPENCODE_SESSION_ID: '', ...extra,
});
const mesh = (who, args, extra = {}, cwd = project) => new Promise((resolve) => {
  const p = spawn(process.execPath, [CLI, ...args], { env: env(who, extra), cwd });
  let out = '', err = '';
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { err += d; });
  p.on('close', (code) => resolve({ code, out: out.trim(), err: err.trim() }));
});
const until = async (fn, ms = 15_000) => {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 200)); }
};

before(async () => {
  hub = createHub({ db: ':memory:', secret: 'test' });
  await new Promise((r) => hub.server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${hub.server.address().port}`;
});
after(async () => {
  for (const who of ['ana', 'ben']) { try { process.kill(Number(fs.readFileSync(path.join(home(who), 'daemon.pid'), 'utf8')), 'SIGTERM'); } catch {} }
  hub.server.closeAllConnections();
  await new Promise((r) => hub.server.close(r));
});

test('an OpenCode session shared from its own shell is answered by Codex, with no tools and nothing saved', async () => {
  const made = await mesh('ana', ['team', 'create', 'Ledger', '--hub', url, '--as', 'ana']);
  assert.equal(made.code, 0, made.err);
  const invite = /mesh join (mesh:\S+)/.exec(made.out)[1];
  assert.equal((await mesh('ben', ['join', invite, '--as', 'ben'])).code, 0);

  // run as OpenCode would: its session id in the environment; the agent shares itself, so ana approves
  const shared = await mesh('ana', ['share', '--name', 'ledger', '--summary', 'Ledger service'], { OPENCODE_SESSION_ID: 'ses_v2' });
  assert.match(shared.out, /Waiting for ana to approve/, shared.err);
  assert.match((await mesh('ana', ['approve', 'ledger'])).out, /ledger/);
  assert.match((await mesh('ana', ['status'])).out, /ledger \(opencode ses_v2/);
  await mesh('ana', ['open', 'ask']);

  const asked = await mesh('ben', ['ask', 'ledger@ana', 'Why Postgres?', '--wait', '20']);
  assert.match(asked.out, /CODEX ANSWER to "Why Postgres\?" \| from the replay: the ledger needs multi-row transactions/, asked.err);
  const call = fs.readFileSync(fakeLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((c) => c.bin === 'codex');
  for (const off of ['shell_tool', 'unified_exec', 'apps', 'plugins', 'browser_use']) assert.ok(call.args.join(' ').includes(`--disable ${off}`), off);
  for (const flag of ['--ephemeral', '--ignore-user-config', '--ignore-rules']) assert.ok(call.args.includes(flag), flag);
  assert.deepEqual(call.args.slice(call.args.indexOf('-s'), call.args.indexOf('-s') + 2), ['-s', 'read-only']);
  assert.match(call.input, /you have no tools/);
});

// An agent that exports no session id (Gemini CLI, Antigravity, Cursor's agent): mesh finds it up the process
// tree and takes its newest session in this folder. A stand-in program with the agent's name runs mesh the way the
// agent's shell tool would.
test('Gemini CLI and OpenCode sessions are found from the agent up the process tree', async () => {
  const bin = path.join(tmp, 'agentbin');
  fs.mkdirSync(bin, { recursive: true });
  for (const name of ['gemini', 'opencode']) {
    fs.writeFileSync(path.join(bin, name), `#!/usr/bin/env node
const { spawnSync } = require('node:child_process');
const r = spawnSync('/bin/sh', ['-c', process.argv.slice(2).join(' ')], { encoding: 'utf8' });
process.stdout.write(r.stdout + r.stderr);
`, { mode: 0o755 });
  }
  const folder = path.join(tmp, 'work', 'invoices');
  fs.mkdirSync(folder, { recursive: true });
  const db = new DatabaseSync(ocDb);
  db.prepare('INSERT INTO session_v2 VALUES (?, ?, NULL, ?)').run('ses_inv', folder, 3000);
  db.prepare('INSERT INTO session_message VALUES (?, ?, ?, ?, ?, ?)').run('i1', 'ses_inv', 'user', 1, 3000, JSON.stringify({ text: 'Render invoices' }));
  db.close();
  const gHome = path.join(tmp, 'gemini-home');
  const chats = path.join(gHome, 'tmp', (await import('node:crypto')).createHash('sha256').update(folder).digest('hex'), 'chats');
  fs.mkdirSync(chats, { recursive: true });
  fs.copyFileSync(gemini, path.join(chats, path.basename(gemini)));
  const run = (agent, extra) => new Promise((resolve) => {
    const p = spawn(path.join(bin, agent), [`${process.execPath} ${CLI} share --name via-${agent} && ${process.execPath} ${CLI} approve via-${agent}`], { env: env('ana', { MESH_GEMINI_HOME: gHome, ...extra }), cwd: folder });
    let out = ''; p.stdout.on('data', (d) => { out += d; }); p.on('close', () => resolve(out));
  });
  assert.match(await run('gemini'), /via-gemini is on the Mesh/);
  assert.match(await run('opencode'), /via-opencode is on the Mesh/);
  const status = (await mesh('ana', ['status'])).out;
  assert.match(status, /via-gemini \(gemini abcd1234/);
  assert.match(status, /via-opencode \(opencode ses_inv/);
  await mesh('ana', ['unshare', 'via-gemini']);
  await mesh('ana', ['unshare', 'via-opencode']);
});

test('asking works from a folder whose agent Mesh cannot read, and late answers wait for that folder', async () => {
  const plain = path.join(tmp, 'plain');
  fs.mkdirSync(plain);
  const r = await mesh('ben', ['ask', 'ledger@ana', 'Which ORM?', '--no-wait'], {}, plain);
  assert.match(r.out, /The answer lands in `mesh inbox`/, r.err);
  const got = await until(async () => { const i = await mesh('ben', ['inbox'], {}, plain); return /CODEX ANSWER to "Which ORM\?"/.test(i.out) && i; });
  assert.match(got.out, /ledger@ana answered/);
  assert.equal((await mesh('ben', ['inbox'], {}, project)).out, 'Nothing new.', 'another folder has its own inbox');
});

test('install-skill reaches every agent once and lets mesh through Codex\'s sandbox', async () => {
  const h = path.join(tmp, 'userhome');
  fs.mkdirSync(path.join(h, '.codex'), { recursive: true });
  fs.mkdirSync(path.join(h, '.gemini', 'skills', 'mesh'), { recursive: true });
  fs.writeFileSync(path.join(h, '.gemini', 'skills', 'mesh', 'SKILL.md'), 'old copy');
  const r = await mesh('ana', ['install-skill'], { HOME: h });
  assert.equal(r.code, 0, r.err);
  for (const d of ['.agents/skills/mesh', '.claude/skills/mesh', '.gemini/skills/mesh']) {
    assert.match(fs.readFileSync(path.join(h, d, 'SKILL.md'), 'utf8'), /name: mesh[\s\S]*OpenCode, Gemini CLI, Antigravity/, d);
  }
  assert.ok(!fs.existsSync(path.join(h, '.codex', 'skills', 'mesh')), 'Codex reads ~/.agents/skills; no second copy');
  assert.ok(!fs.existsSync(path.join(h, '.config', 'opencode')), 'no folder of a tool that is not installed');
  const rules = fs.readFileSync(path.join(h, '.codex', 'rules', 'mesh.rules'), 'utf8');
  assert.match(rules, /prefix_rule\(pattern=\[".*\/bin\/mesh", "ask"\], decision="allow"\)/);
  assert.doesNotMatch(rules, /"(grant|open|accept|approve|remove|revoke)"/, 'owner decisions still ask in Codex');
});
