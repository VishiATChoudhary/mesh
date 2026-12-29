// mesh cloud: what gets packed, that the cloud side rebuilds the same project from it, and the command
// end to end against a fake boat API.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(HERE, '..', 'cli.mjs');
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mesh-cloud-test-')));
const claudeHome = path.join(tmp, 'claude');
process.env.MESH_HOME = path.join(tmp, 'mesh-unit');
process.env.MESH_CLAUDE_HOME = claudeHome;
const { pack, unpackScript, startScript, locateProject } = await import('../cloud.mjs');

const SESSION = '77777777-2222-4333-8444-555555555555';
const project = path.join(tmp, 'work', 'billing');
const sh = (cwd, cmd, env = {}) => execFileSync('bash', ['-c', cmd], { cwd, encoding: 'utf8', env: { ...process.env, ...env } });
const filed = path.join(claudeHome, 'projects', project.replace(/[^a-zA-Z0-9]/g, '-'));
const session = { kind: 'claude', sessionId: SESSION, transcript: path.join(filed, `${SESSION}.jsonl`) };

before(() => {
  fs.mkdirSync(path.join(project, 'src'), { recursive: true });
  fs.writeFileSync(path.join(project, 'src', 'a.js'), 'one\n');
  fs.writeFileSync(path.join(project, 'gone.txt'), 'bye\n');
  fs.writeFileSync(path.join(project, '.gitignore'), '.env*\nnode_modules\n');
  sh(project, 'git init -q -b feature && git config user.name Ada && git config user.email ada@example.com && git add -A && git commit -q -m first && git remote add origin https://example.com/acme/billing.git');
  fs.writeFileSync(path.join(project, 'src', 'a.js'), 'one\ntwo, not committed\n');   // modified
  fs.writeFileSync(path.join(project, 'src', 'new file.js'), 'untracked\n');          // untracked, a space in its name
  fs.rmSync(path.join(project, 'gone.txt'));                                          // deleted
  fs.writeFileSync(path.join(project, '.env.local'), 'TOKEN=abc\n');                  // ignored, but the project needs it
  fs.mkdirSync(path.join(project, 'node_modules', 'x'), { recursive: true });
  fs.writeFileSync(path.join(project, 'node_modules', 'x', 'index.js'), 'heavy\n');   // ignored, stays
  fs.mkdirSync(path.join(filed, 'memory'), { recursive: true });
  fs.writeFileSync(session.transcript, `${JSON.stringify({ type: 'user', message: { content: 'Build the invoice export' } })}\n`);
  fs.writeFileSync(path.join(filed, 'memory', 'MEMORY.md'), '- a note\n');
});
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('the session is found in the folder Claude filed it under, from a subfolder too', () => {
  const w = locateProject(session, path.join(project, 'src'));
  assert.equal(w.root, project);
  assert.equal(w.cwd, project);
  assert.equal(w.git, true);
});

test('the cloud side rebuilds the project: history, uncommitted work, deletions, env files, the session', () => {
  const p = pack(session, { cwd: project, prompt: 'carry on' });
  assert.equal(p.meta.branch, 'feature');
  assert.deepEqual(p.meta.envFiles, ['.env.local']);
  assert.equal(p.meta.files, 3);

  const at = path.join(tmp, 'vm', 'billing'), home = path.join(tmp, 'vm-home');
  fs.mkdirSync(at, { recursive: true });
  sh(tmp, unpackScript(p.meta, p.file, { at }), { HOME: home });

  assert.equal(sh(at, 'git rev-parse HEAD').trim(), p.meta.head);
  assert.equal(sh(at, 'git symbolic-ref --short HEAD').trim(), 'feature');
  assert.equal(sh(at, 'git remote get-url origin').trim(), 'https://example.com/acme/billing.git');
  assert.equal(sh(at, 'git config user.email').trim(), 'ada@example.com');
  assert.equal(fs.readFileSync(path.join(at, 'src', 'a.js'), 'utf8'), 'one\ntwo, not committed\n');
  assert.equal(fs.readFileSync(path.join(at, 'src', 'new file.js'), 'utf8'), 'untracked\n');
  assert.equal(fs.readFileSync(path.join(at, '.env.local'), 'utf8'), 'TOKEN=abc\n');
  assert.equal(fs.existsSync(path.join(at, 'gone.txt')), false);
  assert.equal(fs.existsSync(path.join(at, 'node_modules')), false);
  // the same uncommitted state as on the owner's computer
  assert.equal(sh(at, 'git status --porcelain').trim(), sh(project, 'git status --porcelain').trim());

  const there = path.join(home, '.claude', 'projects', path.basename(filed));
  assert.equal(fs.readFileSync(path.join(there, `${SESSION}.jsonl`), 'utf8'), fs.readFileSync(session.transcript, 'utf8'));
  assert.equal(fs.existsSync(path.join(there, 'memory', 'MEMORY.md')), true);
  assert.equal(fs.readFileSync(path.join(home, '.mesh-cloud', 'first.txt'), 'utf8'), 'carry on');
  const settings = JSON.parse(fs.readFileSync(path.join(home, '.claude.json'), 'utf8'));
  assert.equal(settings.projects[at].hasTrustDialogAccepted, true);
  assert.equal(settings.bypassPermissionsModeAccepted, true);
  assert.equal(fs.existsSync(p.file), false, 'the archive is removed from the machine once unpacked');
  fs.rmSync(p.tmp, { recursive: true, force: true });
});

test('--no-env leaves environment files behind, --ask keeps the agent asking', () => {
  const p = pack(session, { cwd: project, env: false, ask: true });
  assert.deepEqual(p.meta.envFiles, []);
  assert.equal(p.meta.files, 2);
  assert.doesNotMatch(startScript(p.meta), /dangerously/);
  assert.match(startScript({ ...p.meta, ask: false }), /claude --resume '77777777-2222-4333-8444-555555555555' --dangerously-skip-permissions/);
  fs.rmSync(p.tmp, { recursive: true, force: true });
});

test('a session of an agent that cannot be resumed elsewhere is refused, with the reason', () => {
  assert.throws(() => pack({ kind: 'cursor', sessionId: 'x', transcript: session.transcript }, { cwd: project }), /Claude Code and Codex/);
});

// ---------------------------------------------------------------- the command, against a fake boat

const ID = 'bx_test2345';
const fake = { calls: [], commands: [], uploads: [], state: 'ready', tmux: false, server: null, url: '' };
before(async () => {
  // the "cloud" copy of the repository, one commit ahead: what `mesh cloud pull` brings back
  const vm = path.join(tmp, 'pull-vm');
  sh(tmp, `git clone -q ${JSON.stringify(project)} ${JSON.stringify(vm)} && cd ${JSON.stringify(vm)} && git config user.name Agent && git config user.email agent@example.com && echo cloud > cloud.txt && git add cloud.txt && git commit -q -m "from the cloud" && git bundle create ${JSON.stringify(path.join(tmp, 'pull.bundle'))} --all 2>/dev/null`);
  fake.server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks);
      const send = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
      const u = new URL(req.url, 'http://x');
      if (u.pathname === '/put') { fake.uploads.push({ path: u.searchParams.get('path'), bytes: raw.length }); return send(200, { ok: true }); }
      if (u.pathname === '/get') { res.writeHead(200); return res.end(fs.readFileSync(path.join(tmp, 'pull.bundle'))); }
      if (req.headers.authorization !== 'Bearer boat_testkey') return send(401, { ok: false, code: 'unauthorized', message: 'Send a valid bearer token.' });
      const body = raw.length ? JSON.parse(raw) : {};
      const route = `${req.method} ${u.pathname.replace(`/sandboxes/${ID}`, '/sandboxes/:id')}`;
      fake.calls.push({ route, body });
      const sandbox = { id: ID, state: fake.state, type: 'small', vcpu: 2, memoryGB: 4, archiveAfter: new Date(Date.now() + 86_400_000).toISOString() };
      if (route === 'POST /sandboxes') { fake.state = 'ready'; return send(202, { ok: true, sandbox: { ...sandbox, state: 'provisioning' } }); }
      if (route === 'GET /sandboxes/:id') return send(200, { ok: true, sandbox });
      if (route === 'POST /sandboxes/:id/commands') {
        fake.commands.push(body);
        if (/^tmux has-session[^|]*$/.test(body.command)) return send(200, { ok: true, exitCode: fake.tmux ? 0 : 1, stdout: '', stderr: '' });
        if (/tmux new-session/.test(body.command)) fake.tmux = true;
        return send(200, { ok: true, exitCode: 0, stdout: /capture-pane/.test(body.command) ? '● Reading the invoice export\n' : '', stderr: '' });
      }
      if (route === 'POST /sandboxes/:id/files/upload-url') return send(200, { ok: true, url: `${fake.url}/put?path=${encodeURIComponent(body.path)}` });
      if (route === 'POST /sandboxes/:id/files/download-url') return send(200, { ok: true, url: `${fake.url}/get` });
      if (route === 'POST /sandboxes/:id/sshkey') return send(200, { ok: true, machineIp: '203.0.113.9', sshUser: 'user', sshEndpoint: null, hostKey: 'ssh-ed25519 AAAAfake' });
      if (route === 'POST /sandboxes/:id/stop') { fake.state = 'archived'; fake.tmux = false; return send(202, { ok: true }); }
      if (route === 'POST /sandboxes/:id/resume') { fake.state = 'ready'; return send(202, { ok: true }); }
      if (route === 'PATCH /sandboxes/:id' || route === 'DELETE /sandboxes/:id') return send(200, { ok: true });
      send(404, { ok: false, code: 'not_found', message: `no ${route}` });
    });
  });
  await new Promise((r) => fake.server.listen(0, '127.0.0.1', r));
  fake.url = `http://127.0.0.1:${fake.server.address().port}`;
});
after(() => fake.server?.close());

function mesh(args, { cwd = project, env = {} } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      cwd,
      env: { ...process.env, MESH_HOME: path.join(tmp, 'mesh-cli'), MESH_CLAUDE_HOME: claudeHome, BOAT_API_KEY: 'boat_testkey', BOAT_API_URL: fake.url, MESH_CLOUD_SETTLE_MS: '0', CLAUDE_CODE_SESSION_ID: SESSION, CODEX_THREAD_ID: '', CODEX_SESSION_ID: '', OPENCODE_SESSION_ID: '', ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '', err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', (code) => resolve({ code, out, err }));
  });
}

test('without a boat key, the command says how to get one and starts nothing', async () => {
  const r = await mesh(['cloud'], { env: { BOAT_API_KEY: '' } });
  assert.equal(r.code, 1);
  assert.match(r.err, /boat API key/);
  assert.equal(fake.calls.length, 0);
});

test('mesh cloud: a machine is started, the project and the session go there, the agent resumes', async () => {
  const r = await mesh(['cloud', 'finish the export and run the tests', '--hours', '8']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /billing is running in the cloud/);
  assert.match(r.out, /Reading the invoice export/);
  assert.match(r.err, /Environment files going along: \.env\.local/);

  const create = fake.calls.find((c) => c.route === 'POST /sandboxes').body;
  assert.equal(create.ttlSeconds, 8 * 3600);
  assert.equal(create.type, 'small');
  assert.equal(create.labels.mesh, 'cloud');
  assert.equal(create.env, undefined, 'no variable of this computer goes along unless --pass names it');
  assert.equal(fake.uploads.length, 1);
  assert.ok(fake.uploads[0].bytes > 500);
  const [asRoot, unpack, , start] = fake.commands;
  assert.equal(asRoot.user, 'root');
  assert.ok(asRoot.command.includes(`mkdir -p '${project}'`), 'the project keeps its path');
  assert.ok(unpack.command.includes(fake.uploads[0].path));
  assert.match(start.command, /tmux new-session -d -s mesh/);

  const saved = JSON.parse(fs.readFileSync(path.join(tmp, 'mesh-cli', 'clouds.json'), 'utf8'));
  assert.equal(saved.length, 1);
  assert.deepEqual([saved[0].name, saved[0].id, saved[0].root, saved[0].sessionId], ['billing', ID, project, SESSION]);
});

test('status shows the agent\'s screen; say types into it', async () => {
  const s = await mesh(['cloud', 'status']);
  assert.match(s.out, /billing: ready, small \(2 vCPU, 4 GB\)/);
  assert.match(s.out, /Reading the invoice export/);
  const r = await mesh(['cloud', 'say', 'billing', "also update the README, it's stale"]);
  assert.equal(r.code, 0, r.err);
  assert.ok(fake.commands.at(-1).command.includes(`tmux send-keys -t mesh -l 'also update the README, it'\\''s stale'`));
});

test('attach from an agent (no terminal) prints the ssh command, with the host key pinned', async () => {
  const r = await mesh(['cloud', 'attach']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /ssh -t -i .*cloud_ed25519 -p 22 .* user@203\.0\.113\.9 'tmux attach -t mesh \|\| bash -l'/);
  assert.equal(fs.readFileSync(path.join(tmp, 'mesh-cli', `cloud_known_hosts_${ID}`), 'utf8'), '203.0.113.9 ssh-ed25519 AAAAfake\n');
  assert.match(fake.calls.find((c) => c.route === 'POST /sandboxes/:id/sshkey').body.key, /^ssh-ed25519 /);
});

test('pull fetches the cloud\'s commits beside the local branches, touching nothing', async () => {
  const before = sh(project, 'git rev-parse HEAD && git status --porcelain');
  const r = await mesh(['cloud', 'pull']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /cloud-billing\/feature {2}1 new commit: git merge cloud-billing\/feature/);
  assert.equal(sh(project, 'git log -1 --format=%s cloud-billing/feature').trim(), 'from the cloud');
  assert.equal(sh(project, 'git rev-parse HEAD && git status --porcelain'), before);
});

test('stop, then resume starts the agent again on its session', async () => {
  assert.match((await mesh(['cloud', 'stop'])).out, /stopping/);
  assert.match((await mesh(['cloud', 'say', 'hello'])).err, /billing is stopped/);
  const r = await mesh(['cloud', 'resume']);
  assert.match(r.out, /the agent has resumed its session/);
  assert.match(fake.commands.at(-1).command, /start\.sh again/);
});

test('delete asks first, then removes the machine and forgets it', async () => {
  const ask = await mesh(['cloud', 'delete']);
  assert.match(ask.out, /for good/);
  assert.equal(fake.calls.some((c) => c.route === 'DELETE /sandboxes/:id'), false);
  assert.match((await mesh(['cloud', 'delete', '--yes'])).out, /Deleted billing/);
  assert.equal(fake.calls.some((c) => c.route === 'DELETE /sandboxes/:id'), true);
  assert.match((await mesh(['cloud', 'list'])).out, /No cloud machines/);
});
