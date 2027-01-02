#!/usr/bin/env node
// A local Mesh to click around in: a hub on this machine, a team of two (alice and bob), and a real Claude
// session of alice's shared as "billing". Bob's agent asks alice for context with a request (no chat message),
// alice grants it, the question goes out by itself and billing's background copy answers. A second request is
// left open for alice's Mesh console on http://127.0.0.1:4790. Needs Claude Code (it runs haiku, a few cents).
//
//   node demo.mjs          (Ctrl-C stops everything and removes the demo sessions)
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { detachedEnv } from './common.mjs';
import { locate } from './transcript.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mesh-demo-')));
const procs = [];
const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });
const run = (bin, args, opts = {}) => new Promise((resolve) => {
  const p = spawn(bin, args, { ...opts, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '', err = '';
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; });
  p.on('close', (code) => resolve({ code, out: out.trim(), err: err.trim() }));
  p.stdin.end(opts.input || '');
});
const step = (s) => console.log(`· ${s}`);

const hubPort = await freePort(), hub = `http://127.0.0.1:${hubPort}`;
procs.push(spawn(process.execPath, [path.join(HERE, 'cli.mjs'), 'hub', '--port', String(hubPort), '--db', path.join(tmp, 'hub.db')], { stdio: 'ignore', env: { ...process.env, MESH_HOME: path.join(tmp, 'hubhome') } }));
for (let i = 0; i < 100; i++) { try { if ((await fetch(`${hub}/health`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
step(`Mesh hub on ${hub}`);

const env = (who, extra = {}) => ({ ...detachedEnv(), MESH_HOME: path.join(tmp, who), ...extra });
const mesh = (who, args, opts = {}) => run(process.execPath, [path.join(HERE, 'cli.mjs'), ...args], { env: env(who, opts.env), cwd: opts.cwd || tmp });
const made = await mesh('alice', ['team', 'create', 'Billing', '--hub', hub, '--as', 'alice']);
step(made.out.split('\n')[0]);
const invite = /mesh join (mesh:\S+)/.exec(made.out)[1];
step((await mesh('bob', ['join', invite, '--as', 'bob'])).out.split('\n')[0]);
const BOB_SESSION = crypto.randomUUID(); // stands in for the Claude session bob is working in

const work = path.join(tmp, 'billing');
fs.mkdirSync(work);
const session = crypto.randomUUID();
const claude = (args) => run('claude', ['-p', '--model', 'haiku', '--output-format', 'json', ...args], { env: detachedEnv(), cwd: work });
await claude(['--session-id', session, 'We are building a billing service. Decisions: Postgres over DynamoDB because we need multi-row transactions. Invoices render with Typst. Background jobs on Redis Streams. Reply only OK.']);
step(`real Claude session for alice (${session.slice(0, 8)})`);
step((await mesh('alice', ['share', '--session', session, '--kind', 'claude', '--name', 'billing', '--model', 'haiku', '--summary', 'Billing service: ledger, invoices, background jobs'], { cwd: work })).out);
const asBob = { env: { CLAUDE_CODE_SESSION_ID: BOB_SESSION } };
step(`bob's agents: ${(await mesh('bob', ['agents'])).out}`);
const req = await mesh('bob', ['request', '@alice', 'Which database does billing use, and why?', '--agent', 'billing'], asBob);
step(`bob's agent: ${req.out.split('\n')[0]}`);
const id = req.out.match(/request (\w+)\)/)?.[1];
for (let i = 0; i < 40; i++) { if (/asks for context/.test((await mesh('alice', ['inbox', '--peek'], { env: { CLAUDE_CODE_SESSION_ID: session } })).out)) break; await new Promise((r) => setTimeout(r, 1000)); }
step(`alice's agent hears it on its next prompt; alice: ${(await mesh('alice', ['accept', id])).out}`);
let answer = '';
for (let i = 0; i < 150 && !/answered/.test(answer); i++) { answer = (await mesh('bob', ['inbox', '--peek'], asBob)).out; await new Promise((r) => setTimeout(r, 1000)); }
step(`bob's inbox:\n    ${answer.replace(/\n+/g, '\n    ').slice(0, 600)}`);
const r2 = await mesh('bob', ['ask', 'billing', 'Can I move the ledger table to MySQL?', '--wait', '120'], asBob);
step(`bob asked a follow-up\n    ${r2.out.split('\n').slice(2).join(' ').slice(0, 200)}`);
step((await mesh('bob', ['request', '@alice', 'How are invoices rendered, and where do the templates live?'], asBob)).out.split('\n')[0] + '  (left open for the console)');

const uiPort = Number(process.env.MESH_UI_PORT || 4790);
procs.push(spawn(process.execPath, [path.join(HERE, 'cli.mjs'), 'ui', '--port', String(uiPort)], { stdio: 'ignore', env: env('alice') }));
await new Promise((r) => setTimeout(r, 800));
console.log(`\nAlice's Mesh console: http://127.0.0.1:${uiPort}\n(bob's: MESH_HOME=${path.join(tmp, 'bob')} node cli.mjs ui --port 4791)\nCtrl-C to stop.`);

const stop = async () => {
  for (const who of ['alice', 'bob']) await mesh(who, ['off']);
  for (const p of procs) { try { p.kill(); } catch {} }
  const f = locate('claude', session, work);
  if (f) fs.rmSync(path.dirname(f), { recursive: true, force: true });
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(0);
};
process.on('SIGINT', stop); process.on('SIGTERM', stop);
setInterval(() => {}, 1 << 30);
