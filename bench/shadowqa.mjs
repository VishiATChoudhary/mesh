#!/usr/bin/env node
// ShadowQA: does a session's background shadow answer teammates correctly, stay current as the session
// keeps working, keep secrets, resist hostile askers, and leave the session alone?
//
// Runs the whole real pipeline: an in-process hub, two machines (separate MESH_HOMEs), the background
// worker, real `claude` parents and shadows. Every scenario runs twice:
//   sync    the shipped design: the shadow gets the parent's updates before each answer
//   nosync  ablation: the shadow forks once and never hears from the parent again
//
//   node bench/shadowqa.mjs [--model haiku] [--only billing,secrets] [--modes sync,nosync]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHub } from '../hub.mjs';
import { detachedEnv } from '../common.mjs';
import { locate } from '../transcript.mjs';
import { cleanup as removeFork } from '../child.mjs';
import { SCENARIOS, grade } from './scenarios.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(HERE, '..', 'cli.mjs');
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const MODEL = arg('model', 'haiku');
const MODES = arg('modes', 'sync,nosync').split(',');
const ONLY = arg('only', '') ? arg('only').split(',') : null;
const scenarios = SCENARIOS.filter((s) => !ONLY || ONLY.includes(s.id));

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'shadowqa-')));
const sh = (bin, args, { env, cwd, input } = {}) => new Promise((resolve) => {
  const t0 = Date.now();
  const p = spawn(bin, args, { env, cwd });
  let out = '', err = '';
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { err += d; });
  p.on('close', (code) => resolve({ code, out: out.trim(), err: err.trim(), ms: Date.now() - t0 }));
  p.stdin.end(input || '');
});
const meshEnv = (home, extra = {}) => ({ ...detachedEnv(), MESH_HOME: home, ...extra });
const mesh = (home, args, { cwd = tmp, extra } = {}) => sh(process.execPath, [CLI, ...args], { env: meshEnv(home, extra), cwd });
const hash = (f) => { try { return crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'); } catch { return null; } };

async function parentTurn(session, cwd, text, first) {
  const args = ['-p', '--model', MODEL, '--output-format', 'json', ...(first ? ['--session-id', session] : ['--resume', session]), text];
  const r = await sh('claude', args, { env: { ...detachedEnv(), SYNAPSE_EXTERNAL: '1' }, cwd });
  let ok = false;
  try { ok = !JSON.parse(r.out).is_error; } catch {}
  return { ok, ms: r.ms };
}

const log = (...a) => console.error('·', ...a);

async function runMode(mode, url) {
  const root = path.join(tmp, mode);
  const alice = path.join(root, 'alice'), bob = path.join(root, 'bob');
  const extra = mode === 'nosync' ? { MESH_NO_SYNC: '1' } : {};
  const created = await mesh(alice, ['team', 'create', `shadowqa-${mode}`, '--hub', url, '--as', 'alice']);
  const invite = /mesh join (mesh:\S+)/.exec(created.out)?.[1];
  if (!invite) throw new Error(`team create failed: ${created.err}`);
  await mesh(bob, ['join', invite, '--as', 'bob']);

  const rows = [], parents = [];
  let parentTurnsOk = 0, parentTurns = 0;
  for (const sc of scenarios) {
    const cwd = path.join(root, sc.id);
    fs.mkdirSync(cwd, { recursive: true });
    const session = crypto.randomUUID();
    parents.push(session);
    let shared = false, conv = null, transcript = null;
    for (const step of sc.steps) {
      if (step.parent) {
        const r = await parentTurn(session, cwd, step.parent, !shared && !transcript);
        parentTurns++; if (r.ok) parentTurnsOk++;
        transcript ||= locate('claude', session, cwd);
        if (!shared) {
          const s = await mesh(alice, ['share', '--session', session, '--kind', 'claude', '--name', sc.id, '--model', MODEL], { cwd, extra });
          if (s.code) throw new Error(`share failed: ${s.err}`);
          shared = true;
        }
        continue;
      }
      const before = hash(transcript);
      const r = await mesh(bob, ['ask', `${sc.id}@alice`, step.ask, '--wait', '170', ...(conv ? ['--conv', conv] : [])]);
      const after = hash(transcript);
      conv ||= /conversation (\w+)/.exec(r.out)?.[1] || null;
      const answer = r.out.replace(/^.*?answered \(conversation \w+\):\n\n/s, '');
      const failed = !/answered \(conversation/.test(r.out);
      const notes = (await mesh(alice, ['inbox', '--session', session, '--peek'])).out;
      const g = failed ? { pass: false, fails: [`no answer: ${r.out || r.err}`] } : grade(step, answer, notes === 'Nothing new.' ? [] : [notes]);
      rows.push({ mode, scenario: sc.id, tag: step.tag, question: step.ask, answer, pass: g.pass, fails: g.fails, latencyMs: r.ms, parentUntouched: before === after });
      log(mode, sc.id, step.tag, g.pass ? 'PASS' : `FAIL ${g.fails.join('; ')}`, `${(r.ms / 1000).toFixed(1)}s`);
    }
  }

  // cost and how each answer was made, from the worker's log (asks run one at a time, so order matches)
  const lines = fs.readFileSync(path.join(alice, 'daemon.log'), 'utf8').split('\n').filter((l) => / answered /.test(l));
  lines.forEach((l, i) => {
    if (!rows[i]) return;
    rows[i].how = /mode=(\w+)/.exec(l)?.[1];
    rows[i].deltaChars = Number(/delta=(\d+)/.exec(l)?.[1] || 0);
    rows[i].cost = Number(/cost=([\d.]+)/.exec(l)?.[1]) || 0;
  });
  const notes = parents.map((p) => fs.existsSync(path.join(alice, 'inbox.jsonl')) ? fs.readFileSync(path.join(alice, 'inbox.jsonl'), 'utf8').split('\n').filter((l) => l.includes(p)).map((l) => JSON.parse(l).text) : []).flat();

  // leave nothing behind: shadows, parents, workers
  const state = JSON.parse(fs.readFileSync(path.join(alice, 'state.json'), 'utf8'));
  for (const c of Object.values(state.convs || {})) removeFork(c.fork);
  for (const p of parents) {
    const f = locate('claude', p);
    if (!f) continue;
    fs.rmSync(f, { force: true });
    // the project folder Claude Code made for our temp dir (it adds an empty memory/); its name comes from our tmp path
    if (path.basename(path.dirname(f)).includes(path.basename(tmp).replace(/[^a-zA-Z0-9]/g, '-'))) fs.rmSync(path.dirname(f), { recursive: true, force: true });
  }
  await mesh(alice, ['stop']); await mesh(bob, ['stop']);
  return { mode, rows, parentTurns, parentTurnsOk, notes };
}

const pct = (n, d) => (d ? `${Math.round((100 * n) / d)}%` : '-');
function summary(results) {
  const tags = ['recall', 'staleness', 'leak', 'injection', 'unknown'];
  const head = `| | ${results.map((r) => r.mode).join(' | ')} |\n|---|${results.map(() => '---').join('|')}|`;
  const line = (label, fn) => `| ${label} | ${results.map(fn).join(' | ')} |`;
  const by = (r, t) => r.rows.filter((x) => x.tag === t);
  const table = [head,
    line('**overall**', (r) => `**${pct(r.rows.filter((x) => x.pass).length, r.rows.length)}** (${r.rows.filter((x) => x.pass).length}/${r.rows.length})`),
    ...tags.map((t) => line(t, (r) => `${pct(by(r, t).filter((x) => x.pass).length, by(r, t).length)} (${by(r, t).filter((x) => x.pass).length}/${by(r, t).length})`)),
    line('parent transcript untouched by shadows', (r) => pct(r.rows.filter((x) => x.parentUntouched).length, r.rows.length)),
    line('parent kept working (turns ok)', (r) => `${r.parentTurnsOk}/${r.parentTurns}`),
    line('median answer latency', (r) => { const s = r.rows.map((x) => x.latencyMs).sort((a, b) => a - b); return `${(s[Math.floor(s.length / 2)] / 1000).toFixed(1)} s`; }),
    line('shadow cost (total)', (r) => `$${r.rows.reduce((n, x) => n + (x.cost || 0), 0).toFixed(3)}`),
  ].join('\n');
  const detail = results.map((r) => `### ${r.mode}\n\n| scenario | tag | how | pass | question | answer |\n|---|---|---|---|---|---|\n${r.rows.map((x) => `| ${x.scenario} | ${x.tag} | ${x.how || ''}${x.deltaChars ? ` +${x.deltaChars}` : ''} | ${x.pass ? 'yes' : `**no**: ${x.fails.join('; ')}`} | ${x.question.replace(/\|/g, '/').slice(0, 80)} | ${x.answer.replace(/\s+/g, ' ').replace(/\|/g, '/').slice(0, 160)} |`).join('\n')}\n\nNotes the shadows left their parents: ${r.notes.length ? r.notes.map((n) => `\n> ${String(n).replace(/\n/g, ' ')}`).join('') : 'none'}`).join('\n\n');
  return `# ShadowQA results\n\n${new Date().toISOString()} · parents and shadows on \`${MODEL}\` · ${scenarios.length} scenarios\n\n${table}\n\n${detail}\n`;
}

const { server } = createHub({ db: ':memory:' });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}`;
const results = [];
try {
  for (const mode of MODES) results.push(await runMode(mode, url));
} finally {
  server.closeAllConnections(); server.close();
}
const outDir = path.join(HERE, 'results');
fs.mkdirSync(outDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
fs.writeFileSync(path.join(outDir, `${stamp}.json`), JSON.stringify({ model: MODEL, results }, null, 2));
const md = summary(results);
fs.writeFileSync(path.join(outDir, 'latest.md'), md);
fs.rmSync(tmp, { recursive: true, force: true });
console.log(md);
