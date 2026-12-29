// `mesh cloud`: move the agent session this runs in to a cloud machine, so the laptop can close.
// The project is rebuilt there at the same path (so the session's own file references still hold), the
// session's transcript goes along, and the agent resumes it inside tmux. Nothing local is changed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { HOME, readJSON, writeJSON, update } from './common.mjs';
import { CODEX_HOME } from './transcript.mjs';
import { boat, isReady, isStopped } from './boat.mjs';

const CLOUDS = path.join(HOME, 'clouds.json');   // the machines this computer started
const KEYFILE = path.join(HOME, 'cloud.json');   // { key }: the boat API key, when not in BOAT_API_KEY
const SSH_KEY = path.join(HOME, 'cloud_ed25519');
const TMUX = 'mesh';
const RESUMABLE = ['claude', 'codex'];
// folders that are rebuilt, never copied, when the project is not a git repository
const HEAVY = ['node_modules', '.venv', 'venv', '__pycache__', '.next', 'dist', 'build', 'target', '.git', '.DS_Store'];
const ENV_FILE = /^\.env(\..+)?$/;

const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
const git = (cwd, args, opts = {}) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', maxBuffer: 256 << 20, stdio: ['ignore', 'pipe', 'ignore'], ...opts });
const tryGit = (cwd, args) => { try { return git(cwd, args).trim(); } catch { return ''; } };
const tar = (args) => execFileSync('tar', args, { env: { ...process.env, COPYFILE_DISABLE: '1' }, stdio: ['ignore', 'ignore', 'pipe'] });
const size = (n) => (n > 1 << 30 ? `${(n / (1 << 30)).toFixed(1)} GB` : n > 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} kB`);
const clouds = () => readJSON(CLOUDS, []);

const CONTINUE = `This session was moved from its owner's computer to a cloud machine with \`mesh cloud\`. The project is at the same path with the same files, uncommitted work included. The owner is away and that computer may be off. Carry on with the work you were doing. Commit as you go: the owner collects your work with git.`;
const AGAIN = 'The cloud machine was stopped and has started again. Running processes ended; the files are as you left them. Carry on with the work you were doing.';

// ---------------------------------------------------------------- what to move

// Where the session lives. Claude Code files a session under the folder it was started in, so that folder is
// the one whose name matches the transcript's; the agent has to start there again to find the session.
export function locateProject(session, cwd = process.cwd()) {
  let start = cwd;
  if (session.kind === 'claude' && session.transcript) {
    const filed = path.basename(path.dirname(session.transcript));
    for (let d = cwd; ; d = path.dirname(d)) {
      if (d.replace(/[^a-zA-Z0-9]/g, '-') === filed) { start = d; break; }
      if (d === path.dirname(d)) break;
    }
  }
  const top = tryGit(start, ['rev-parse', '--show-toplevel']);
  const root = top && tryGit(top, ['rev-parse', '--verify', 'HEAD']) ? top : start;
  if (root === os.homedir() || root === path.dirname(root)) throw new Error(`Run this from a project folder: ${root} is not one.`);
  return { root, cwd: start, git: root === top && Boolean(tryGit(top, ['rev-parse', '--verify', 'HEAD'])) };
}

// Everything the cloud machine needs, as one archive: the repository's history (a git bundle), the working files
// that differ from it, the environment files git ignores, and the session's transcript.
export function pack(session, { cwd = process.cwd(), env = true, prompt = CONTINUE, ask = false, tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mesh-cloud-')) } = {}) {
  if (!RESUMABLE.includes(session.kind)) throw new Error(`mesh cloud moves Claude Code and Codex sessions. A ${session.kind} session cannot be resumed on another machine yet.`);
  if (!session.transcript || !fs.existsSync(session.transcript)) throw new Error('This session has no transcript on disk yet. Send it one message first.');
  const where = locateProject(session, cwd);
  const stage = path.join(tmp, 'stage');
  fs.mkdirSync(stage, { recursive: true });
  const meta = { kind: session.kind, sessionId: session.sessionId, root: where.root, cwd: where.cwd, git: where.git, ask, envFiles: [], files: 0 };

  if (where.git) {
    const { root } = where;
    meta.branch = tryGit(root, ['symbolic-ref', '--short', '-q', 'HEAD']);
    meta.head = tryGit(root, ['rev-parse', 'HEAD']);
    meta.origin = tryGit(root, ['remote', 'get-url', 'origin']);
    meta.user = { name: tryGit(root, ['config', 'user.name']), email: tryGit(root, ['config', 'user.email']) };
    git(root, ['bundle', 'create', path.join(stage, 'repo.bundle'), 'HEAD']);
    const list = (args) => git(root, ['ls-files', '-z', ...args]).split('\0').filter(Boolean);
    const gone = new Set(list(['-d']));
    const changed = [...new Set([...list(['-m']), ...list(['-o', '--exclude-standard'])])].filter((f) => !gone.has(f));
    const envs = env ? list(['-o', '-i', '--exclude-standard']).filter((f) => ENV_FILE.test(path.basename(f)) && !f.split('/').some((p) => HEAVY.includes(p))) : [];
    meta.envFiles = envs;
    const files = [...changed, ...envs].filter((f) => { try { return fs.lstatSync(path.join(root, f)).isFile() || fs.lstatSync(path.join(root, f)).isSymbolicLink(); } catch { return false; } });
    meta.files = files.length;
    if (files.length) {
      fs.writeFileSync(path.join(tmp, 'files'), files.join('\0'));
      tar(['-czf', path.join(stage, 'work.tgz'), '-C', root, '--null', '-T', path.join(tmp, 'files')]);
    }
    if (gone.size) fs.writeFileSync(path.join(stage, 'deleted'), [...gone].join('\0'));
  } else {
    tar(['-czf', path.join(stage, 'work.tgz'), '-C', where.root, ...HEAVY.flatMap((d) => ['--exclude', d]), ...(env ? [] : ['--exclude', '.env*']), '.']);
  }

  // the session, at the place the agent looks for it: under the home folder of the cloud machine
  const home = path.join(stage, 'home');
  if (session.kind === 'claude') {
    const from = path.dirname(session.transcript);
    const to = path.join(home, '.claude', 'projects', path.basename(from));
    fs.mkdirSync(to, { recursive: true });
    fs.copyFileSync(session.transcript, path.join(to, path.basename(session.transcript)));
    for (const extra of [session.sessionId, 'memory']) {   // subagent transcripts, and what the project remembers
      if (fs.existsSync(path.join(from, extra))) fs.cpSync(path.join(from, extra), path.join(to, extra), { recursive: true });
    }
  } else {
    const rel = path.relative(CODEX_HOME, session.transcript);
    const to = path.join(home, '.codex', rel.startsWith('..') ? path.join('sessions', path.basename(session.transcript)) : rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(session.transcript, to);
  }
  const mine = path.join(home, '.mesh-cloud');
  fs.mkdirSync(mine, { recursive: true });
  fs.writeFileSync(path.join(mine, 'first.txt'), prompt);
  fs.writeFileSync(path.join(mine, 'again.txt'), AGAIN);
  fs.writeFileSync(path.join(mine, 'start.sh'), startScript(meta), { mode: 0o755 });
  fs.writeFileSync(path.join(stage, 'meta.json'), JSON.stringify(meta, null, 2));

  const file = path.join(tmp, 'package.tgz');
  tar(['-czf', file, '-C', stage, '.']);
  return { file, bytes: fs.statSync(file).size, meta, tmp };
}

// ---------------------------------------------------------------- what runs on the cloud machine

// The agent, resumed on its session. `start.sh first` hands it the owner's task, `start.sh again` a restart note.
export function startScript(meta) {
  const agent = meta.kind === 'claude'
    ? `claude --resume ${q(meta.sessionId)}${meta.ask ? '' : ' --dangerously-skip-permissions'}`
    : `codex resume ${q(meta.sessionId)}${meta.ask ? '' : ' --dangerously-bypass-approvals-and-sandbox'}`;
  return `#!/bin/bash -l
export PATH="$HOME/.local/bin:$HOME/.npm-global/bin:$PATH"
cd ${q(meta.cwd)} || exit 1
P="$(cat "$HOME/.mesh-cloud/\${1:-first}.txt" 2>/dev/null)"
if [ -n "$P" ]; then ${agent} "$P"; else ${agent}; fi
echo; echo "The agent ended. Start it again: bash ~/.mesh-cloud/start.sh again"
exec bash -l
`;
}

// As root: the project's folder, at the path it has on the owner's computer, and tmux.
export const rootScript = (meta) => `set -e
mkdir -p ${q(meta.root)}
chown "$(id -un 1000 2>/dev/null || echo user)": ${q(meta.root)}
command -v tmux >/dev/null && command -v git >/dev/null || { apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq tmux git >/dev/null; }
`;

// As the sandbox user: unpack the archive into the project and the home folder. `at` moves the project
// elsewhere (the tests rebuild it next to the original).
export function unpackScript(meta, pkg, { at = meta.root } = {}) {
  const cwd = at === meta.root ? meta.cwd : path.join(at, path.relative(meta.root, meta.cwd));
  const repo = !meta.git ? '' : `
if [ -e .git ]; then echo "There is already a repository at ${at}." >&2; exit 3; fi
git init -q ${meta.branch ? `-b ${q(meta.branch)}` : ''}
git fetch -q "$S/repo.bundle" HEAD
${meta.branch ? 'git reset -q --hard FETCH_HEAD' : 'git checkout -q --detach FETCH_HEAD'}
${meta.origin ? `git remote add origin ${q(meta.origin)}` : ''}
${meta.user?.name ? `git config user.name ${q(meta.user.name)}` : ''}
${meta.user?.email ? `git config user.email ${q(meta.user.email)}` : ''}`;
  const trust = meta.kind === 'claude' ? `
python3 - ${q(cwd)} ${meta.ask ? 'ask' : 'go'} <<'PY'
import json, os, sys
p = os.path.expanduser('~/.claude.json')
try: d = json.load(open(p))
except Exception: d = {}
d['hasCompletedOnboarding'] = True
if sys.argv[2] == 'go': d['bypassPermissionsModeAccepted'] = True
pr = d.setdefault('projects', {}).setdefault(sys.argv[1], {})
pr['hasTrustDialogAccepted'] = True
pr['hasCompletedProjectOnboarding'] = True
json.dump(d, open(p, 'w'), indent=2)
PY` : `
mkdir -p "$HOME/.codex"
grep -qsF ${q(`[projects."${cwd}"]`)} "$HOME/.codex/config.toml" || printf '\\n[projects."%s"]\\ntrust_level = "trusted"\\n' ${q(cwd)} >> "$HOME/.codex/config.toml"`;
  return `set -e
S="$(mktemp -d)"
tar -xzf ${q(pkg)} -C "$S"
cd ${q(at)}${repo}
if [ -f "$S/work.tgz" ]; then tar -xzf "$S/work.tgz" -C ${q(at)}; fi
if [ -f "$S/deleted" ]; then xargs -0 rm -f -- < "$S/deleted"; fi
mkdir -p "$HOME"
cp -R "$S/home/." "$HOME/"${trust}
rm -rf "$S" ${q(pkg)}
`;
}

// The agent's own program: boat machines come with Claude Code and Codex; install it when one does not.
const agentScript = (kind) => (kind === 'claude'
  ? `bash -lc 'export PATH="$HOME/.local/bin:$PATH"; command -v claude >/dev/null || curl -fsSL https://claude.ai/install.sh | bash >/dev/null 2>&1; command -v claude'`
  : `bash -lc 'export PATH="$HOME/.npm-global/bin:$PATH"; command -v codex >/dev/null || npm install -g @openai/codex >/dev/null 2>&1; command -v codex'`);

const launch = (which) => `tmux has-session -t ${TMUX} 2>/dev/null || tmux new-session -d -s ${TMUX} -x 200 -y 50 "bash $HOME/.mesh-cloud/start.sh ${which}"`;
const screen = `tmux capture-pane -p -t ${TMUX} -S -60 2>/dev/null | grep -v '^[[:space:]]*$' | tail -n 25`;

// ---------------------------------------------------------------- the command

function provider() {
  const key = process.env.BOAT_API_KEY || readJSON(KEYFILE, null)?.key;
  if (!key) throw new Error('mesh cloud runs on boat.dev and needs your boat API key. Make one with `boat api-key create mesh`, then save it: `mesh cloud key < key.txt` (or set BOAT_API_KEY).');
  return boat(key);
}

function pick(name) {
  const all = clouds();
  if (!all.length) throw new Error('No cloud machines from this computer. `mesh cloud` in an agent session starts one.');
  if (name) {
    const c = all.find((x) => x.name === name || x.id === name);
    if (!c) throw new Error(`No cloud machine "${name}". You have: ${all.map((x) => x.name).join(', ')}.`);
    return c;
  }
  const here = all.filter((c) => process.cwd() === c.root || process.cwd().startsWith(`${c.root}${path.sep}`));
  if (here.length === 1) return here[0];
  if (all.length === 1) return all[0];
  throw new Error(`Which one? ${all.map((x) => x.name).join(', ')}.`);
}

const when = (iso) => { if (!iso) return 'never'; const m = Math.round((new Date(iso) - Date.now()) / 60000); return m <= 0 ? 'now' : m < 90 ? `in ${m} min` : m < 2880 ? `in ${Math.round(m / 60)} h` : `in ${Math.round(m / 1440)} days`; };
const awake = async (b, c) => { const s = await b.get(c.id); if (!isReady(s)) throw new Error(`${c.name} is ${isStopped(s) ? 'stopped' : s.state}. \`mesh cloud resume ${c.name}\` starts it again.`); return s; };

const SUBS = {
  async key() {
    const key = fs.readFileSync(0, 'utf8').trim();
    if (!/^(boat|box)_\S+$/.test(key)) throw new Error('That is not a boat API key (they start with boat_). Pass it on standard input: `mesh cloud key < key.txt`.');
    writeJSON(KEYFILE, { key });
    return `Saved in ${KEYFILE}.`;
  },

  async list() {
    const all = clouds();
    if (!all.length) return 'No cloud machines from this computer.';
    const b = provider();
    const rows = await Promise.all(all.map(async (c) => {
      try { const s = await b.get(c.id); return `${c.name.padEnd(22)} ${(isStopped(s) ? 'stopped' : s.state).padEnd(9)} ${c.kind.padEnd(7)} ${c.root}${isReady(s) ? `   stops ${when(s.archiveAfter)}` : ''}`; } catch (e) { return `${c.name.padEnd(22)} ${e.status === 404 ? 'gone' : 'unknown'}      ${c.kind.padEnd(7)} ${c.root}`; }
    }));
    return rows.join('\n');
  },

  async status({ pos }) {
    const c = pick(pos[0]), b = provider();
    const s = await b.get(c.id);
    const head = `${c.name}: ${isStopped(s) ? 'stopped' : s.state}, ${s.type} (${s.vcpu} vCPU, ${s.memoryGB} GB), ${c.kind} session ${c.sessionId.slice(0, 8)} in ${c.root}`;
    if (!isReady(s)) return `${head}\n\`mesh cloud resume ${c.name}\` starts it again${s.dataExpiredAt ? ' (its data has expired)' : ''}.`;
    const r = await b.exec(c.id, screen);
    return `${head}\nStops by itself ${when(s.archiveAfter)}.\n\n${r.stdout.trim() || '(the agent is not running: `mesh cloud resume` starts it)'}`;
  },

  async say({ pos }) {
    const all = clouds();
    const named = pos.length > 1 && all.some((x) => x.name === pos[0]);
    const c = pick(named ? pos[0] : undefined), text = pos.slice(named ? 1 : 0).join(' ').trim();
    if (!text) throw new Error('usage: mesh cloud say [name] <message for the agent>');
    const b = provider();
    await awake(b, c);
    await b.run(c.id, `tmux send-keys -t ${TMUX} -l ${q(text)} && sleep 0.3 && tmux send-keys -t ${TMUX} Enter`);
    return `Sent to ${c.name}. \`mesh cloud status ${c.name}\` shows what it does with it.`;
  },

  async attach({ pos }) {
    const c = pick(pos[0]), b = provider();
    await awake(b, c);
    if (!fs.existsSync(SSH_KEY)) execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'mesh-cloud', '-f', SSH_KEY]);
    const at = await b.sshKey(c.id, fs.readFileSync(`${SSH_KEY}.pub`, 'utf8').trim());
    const known = path.join(HOME, `cloud_known_hosts_${c.id}`);
    fs.writeFileSync(known, `${at.port === 22 ? at.host : `[${at.host}]:${at.port}`} ${at.hostKey}\n`, { mode: 0o600 });
    const args = ['-t', '-i', SSH_KEY, '-p', String(at.port), '-o', 'StrictHostKeyChecking=yes', '-o', `UserKnownHostsFile=${known}`, '-o', 'IdentitiesOnly=yes', `${at.user}@${at.host}`, `tmux attach -t ${TMUX} || bash -l`];
    if (!process.stdin.isTTY) return `Open a terminal and run:\n\nssh ${args.map((a) => (/[^\w@.:=/-]/.test(a) ? q(a) : a)).join(' ')}\n\nDetach with Ctrl-b d; the agent keeps running.`;
    spawnSync('ssh', args, { stdio: 'inherit' });
    return '';
  },

  async pull({ pos }) {
    const c = pick(pos[0]), b = provider();
    await awake(b, c);
    if (!c.git) throw new Error(`${c.root} is not a git repository, so there are no commits to collect. \`mesh cloud attach\` gets you to the files.`);
    const remote = `/tmp/mesh-pull-${c.id}.bundle`;
    const dirty = (await b.run(c.id, `cd ${q(c.root)} && git bundle create ${remote} --all >/dev/null 2>&1 && git status --porcelain | head -n 20`)).trim();
    const file = path.join(os.tmpdir(), `mesh-pull-${c.id}-${Date.now()}.bundle`);
    await b.download(c.id, remote, file);
    const ns = `cloud-${c.name}`;
    try { git(c.root, ['fetch', '-q', file, `+refs/heads/*:refs/remotes/${ns}/*`]); } finally { fs.rmSync(file, { force: true }); }
    const lines = tryGit(c.root, ['for-each-ref', '--format=%(refname:short)', `refs/remotes/${ns}`]).split('\n').filter(Boolean).map((ref) => {
      const ahead = tryGit(c.root, ['rev-list', '--count', `HEAD..${ref}`]);
      return `  ${ref}${ahead === '0' ? '  (nothing new)' : `  ${ahead} new commit${ahead === '1' ? '' : 's'}: git merge ${ref}`}`;
    });
    return `Fetched from ${c.name} into ${c.root}; your branches and files are untouched.\n${lines.join('\n')}${dirty ? `\n\nNot committed there yet, so not fetched:\n${dirty}\n\`mesh cloud say ${c.name} "commit your work"\` asks the agent to.` : ''}`;
  },

  async stop({ pos }) {
    const c = pick(pos[0]);
    await provider().stop(c.id);
    return `${c.name} is stopping. Its disk is kept at least 14 days and costs nothing meanwhile; the agent's process ends. \`mesh cloud resume ${c.name}\` brings it back.`;
  },

  async resume({ pos }) {
    const c = pick(pos[0]), b = provider();
    const s = await b.get(c.id);
    if (!isReady(s)) await b.resume(c.id);
    const had = await b.exec(c.id, `tmux has-session -t ${TMUX}`);
    if (had.code !== 0) await b.run(c.id, launch('again'));
    return `${c.name} is running${had.code !== 0 ? ', and the agent has resumed its session' : ''}. \`mesh cloud attach ${c.name}\` opens it.`;
  },

  async extend({ pos, f }) {
    const c = pick(pos[0]);
    const hours = f.forever ? 0 : Number(f.hours);
    if (!f.forever && !(hours > 0)) throw new Error('usage: mesh cloud extend [name] --hours N | --forever');
    await provider().extend(c.id, hours);
    return hours ? `${c.name} now stops by itself in ${hours} h.` : `${c.name} no longer stops by itself. It bills until you run \`mesh cloud stop ${c.name}\`.`;
  },

  async delete({ pos, f }) {
    const c = pick(pos[0]);
    if (!f.yes) return `This deletes ${c.name} and everything on it, for good. Collect its work first (\`mesh cloud pull ${c.name}\`), then: mesh cloud delete ${c.name} --yes`;
    try { await provider().remove(c.id); } catch (e) { if (e.status !== 404) throw e; }
    update(CLOUDS, [], (all) => { const i = all.findIndex((x) => x.id === c.id); if (i >= 0) all.splice(i, 1); });
    return `Deleted ${c.name}.`;
  },
};

// mesh cloud [task...]: move this session.
async function move({ pos, f }, { me }) {
  const session = me(f);
  const b = provider();
  const hours = f.forever ? 0 : f.hours != null ? Number(f.hours) : 24;
  if (Number.isNaN(hours) || hours < 0) throw new Error('--hours takes a number of hours (or use --forever).');
  const type = typeof f.type === 'string' ? f.type : 'small';
  const task = pos.join(' ').trim();
  const say = (line) => process.stderr.write(`${line}\n`);

  const p = pack(session, { env: !f['no-env'], ask: Boolean(f.ask), prompt: task ? `${CONTINUE}\n\nThe owner's instruction for you now: ${task}` : CONTINUE });
  try {
    const { meta } = p;
    const taken = new Set(clouds().map((c) => c.name));
    let name = String(typeof f.name === 'string' ? f.name : path.basename(meta.root)).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'project';
    for (let i = 2; taken.has(name); i++) name = `${name.replace(/-\d+$/, '')}-${i}`;
    say(`Packed ${meta.root}: ${meta.git ? `branch ${meta.branch || meta.head.slice(0, 8)}, ${meta.files} uncommitted or untracked file${meta.files === 1 ? '' : 's'}` : 'all files (not a git repository)'}, the ${meta.kind} session (${size(p.bytes)}).`);
    if (meta.envFiles.length) say(`Environment files going along: ${meta.envFiles.join(', ')}  (--no-env leaves them here)`);
    if (f.dry) return `Dry run: nothing was started. The archive is ${p.file}.`;

    const pass = Object.fromEntries(String(typeof f.pass === 'string' ? f.pass : '').split(',').map((k) => k.trim()).filter(Boolean).map((k) => { if (process.env[k] == null) throw new Error(`--pass ${k}: that variable is not set here.`); return [k, process.env[k]]; }));
    say(`Starting a ${type} machine on boat...`);
    const created = await b.create({ name: `mesh-${name}`, type, hours, labels: { mesh: 'cloud', session: meta.sessionId.slice(0, 60) }, env: pass });
    const entry = { name, id: created.id, kind: meta.kind, sessionId: meta.sessionId, root: meta.root, cwd: meta.cwd, git: meta.git, branch: meta.branch || '', createdAt: new Date().toISOString() };
    update(CLOUDS, [], (all) => { all.push(entry); });   // recorded before anything can fail: a machine that bills is never lost track of
    try {
      await b.wait(created.id);
      say('Setting it up: the project, at the same path...');
      const remote = `/tmp/mesh-cloud-${created.id}.tgz`;
      await b.run(created.id, rootScript(meta), { user: 'root', timeout: 300 });
      await b.upload(created.id, p.file, remote);
      await b.run(created.id, unpackScript(meta, remote), { timeout: 600 });
      const agent = await b.exec(created.id, agentScript(meta.kind), { timeout: 600 });
      if (agent.code !== 0) throw new Error(`${meta.kind === 'claude' ? 'Claude Code' : 'Codex'} is not on the cloud machine and could not be installed.`);
      say('Resuming the session there...');
      await b.run(created.id, launch('first'));
      await new Promise((r) => setTimeout(r, Number(process.env.MESH_CLOUD_SETTLE_MS ?? 6000)));
      const seen = (await b.exec(created.id, screen)).stdout.trim();
      return [
        `${name} is running in the cloud (${created.id}). This computer can close.`,
        hours ? `It stops by itself in ${hours} h (\`mesh cloud extend ${name} --hours N\`).` : `It never stops by itself: it bills until \`mesh cloud stop ${name}\`.`,
        '',
        `  mesh cloud status ${name}        what the agent is doing`,
        `  mesh cloud say ${name} "..."     tell it something`,
        `  mesh cloud attach ${name}        open its terminal (from a terminal of yours)`,
        `  mesh cloud pull ${name}          fetch its commits into this repository`,
        `  mesh cloud stop ${name}          stop paying; \`resume\` brings it back`,
        '',
        'The session there has its own copy of this conversation from here on. Stop working in this one, or the two diverge.',
        seen ? `\nIts screen now:\n${seen}` : '',
        /log ?in|sign ?in|\/login|api key|not authenticated/i.test(seen) ? `\nThe agent there asks to sign in. Connect your subscription once at https://boat.dev/dashboard?tab=agents (every machine then gets it), or \`mesh cloud attach ${name}\` and sign in.` : '',
      ].join('\n').trim();
    } catch (e) {
      throw new Error(`${e.message}\n\nThe machine ${name} (${created.id}) was started and is billing. \`mesh cloud delete ${name} --yes\` removes it; \`mesh cloud attach ${name}\` lets you look.`);
    }
  } finally {
    if (!f.dry) fs.rmSync(p.tmp, { recursive: true, force: true });
  }
}

export async function cloudCommand(args, deps) {
  const [sub, ...rest] = args.pos;
  if (sub && Object.hasOwn(SUBS, sub) && (sub === 'say' || rest.length <= 1)) return SUBS[sub]({ pos: rest, f: args.f });
  return move(args, deps);
}
