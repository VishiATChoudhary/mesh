// The background worker: one per machine, started by `mesh share`, detached from every session.
// It keeps the hub's view of my shared sessions fresh, takes questions for them and has a child
// answer each, and files answers to my own questions into the asking session's inbox.
import fs from 'node:fs';
import path from 'node:path';
import { FILES, HOME, readJSON, writeJSON, update, call, config, shares, inboxPost } from './common.mjs';
import { readSince, format, transcriptMtime } from './transcript.mjs';
import * as child from './child.mjs';
import { activeSessions, findSession, nameFor } from './local.mjs';

export const TIMING = { publishMs: Number(process.env.MESH_TICK_MS) || 15_000, pollWaitMs: 25_000, maxRunning: 2, idleExitMs: 10 * 60_000 };
const log = (...a) => { try { fs.appendFileSync(FILES.log, `${new Date().toISOString()} ${a.join(' ')}\n`); } catch {} };
const clip = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);

// ---------------------------------------------------------------- publishing

const seen = new Map(); // local -> mtime published
export async function publish({ force = false } = {}) {
  const list = shares().filter((s) => !s.pending); // an agent that shared itself waits for its owner
  const agents = [];
  for (const s of list) {
    const mtime = transcriptMtime(s.transcript);
    const changed = force || seen.get(s.local) !== mtime;
    const a = { local: s.local, name: s.name, kind: s.kind, project: s.project, summary: s.summary || '', ...(s.teams?.length ? { teams: s.teams } : {}) };
    if (changed) {
      const { messages } = readSince(s.transcript, s.kind, 0, 2 << 20);
      a.digest = format(messages, 12_000, 1200);
      if (!s.summary) {
        const ask = [...messages].reverse().find((m) => m.role === 'user');
        a.summary = ask ? `working on: ${clip(ask.text.replace(/\s+/g, ' '), 200)}` : '';
      }
    }
    agents.push(a);
    seen.set(s.local, mtime);
  }
  const gone = readJSON(FILES.state, {}).gone || [];
  const r = await call('publish', { agents, gone });
  // shares the hub turned away: the person is at their limit of agents on the Mesh
  update(FILES.state, {}, (st) => {
    if (gone.length) st.gone = (st.gone || []).filter((g) => !gone.includes(g));
    if (r?.refused?.length) { st.refused = r.refused; st.limitNote = r.note; } else { delete st.refused; delete st.limitNote; }
  });
  return agents.length;
}

// ---------------------------------------------------------------- active agents

// The sessions on this machine, listed for the owner on the web (Active agents): kind, folder and when it last
// changed. Titles only with `mesh active titles`; `mesh active off` lists nothing. Sessions the owner clicked Share on
// come back as orders, and are shared here just as `mesh share` would.
export async function publishLocal() {
  const cfg = config();
  if (!cfg?.user || !cfg?.token) return 0; // accounts only
  const mode = cfg.active || 'basic';
  const list = mode === 'off' ? [] : await activeSessions({ titles: mode === 'titles' });
  const sessions = list.map((s) => ({ id: s.id, kind: s.kind, project: s.project, at: Math.round(s.at), ...(mode === 'titles' && s.title ? { title: s.title } : {}) }));
  const r = await call('local/publish', { sessions, titles: mode === 'titles' });
  for (const o of r.orders || []) {
    try { await shareFromWeb(o); } catch (e) { log('share from the web failed:', e.message); }
  }
  return sessions.length;
}
async function shareFromWeb(o) {
  const s = await findSession(o.local);
  const name = String(o.name || shares().find((x) => x.local === s.id)?.name || nameFor(s)).slice(0, 40);
  const share = { local: s.id, sessionId: s.id, kind: s.kind, transcript: s.transcript, cwd: s.cwd, project: s.project, name, summary: '', at: Date.now() };
  update(FILES.shares, [], (l) => { const i = l.findIndex((x) => x.local === s.id); if (i >= 0) l[i] = { ...l[i], ...share, pending: undefined }; else l.push(share); });
  update(FILES.state, {}, (st) => { if (st.gone) st.gone = st.gone.filter((g) => g !== s.id); });
  log('shared from the web', s.id, 'as', name);
  await publish({ force: true });
}

// ---------------------------------------------------------------- answering

const queues = new Map(); // local -> [ask]
const busy = new Set();   // locals with a child running
let running = 0;

export function enqueue(ask) {
  const q = queues.get(ask.local) || [];
  q.push(ask);
  queues.set(ask.local, q);
  pump();
}

export const idle = () => running === 0 && [...queues.values()].every((q) => !q.length);

function pump() {
  for (const [local, q] of queues) {
    if (running >= TIMING.maxRunning) return;
    if (!q.length || busy.has(local)) continue;
    const ask = q.shift();
    busy.add(local); running++;
    answer(ask).catch((e) => log('answer failed', e.message)).finally(() => { busy.delete(local); running--; pump(); });
  }
}

export let spawnImpl; // tests swap in a fake
export const _setSpawn = (fn) => { spawnImpl = fn; };

// A journal kept on the hub (an agent in an app or in the cloud, connected by its key) has no machine of its own:
// this one answers for it, from the journal the hub hands over with the question. Nothing of it is kept in shares.
export function hostedShare(ask) {
  if (!ask.hosted || !/^j-[a-z0-9._-]+$/.test(String(ask.local))) return null;
  const dir = path.join(HOME, 'hosted');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `${ask.local}.jsonl`);
  const lines = String(ask.hosted.digest || '').split(/\n\n(?=(?:AGENT|USER): )/).map((t) => t.trim()).filter(Boolean)
    .map((t) => JSON.stringify({ role: t.startsWith('USER: ') ? 'user' : 'assistant', text: t.replace(/^(AGENT|USER): /, '') }));
  fs.writeFileSync(file, lines.length ? `${lines.join('\n')}\n` : '', { mode: 0o600 });
  return { local: ask.local, sessionId: ask.local, kind: 'journal', transcript: file, name: String(ask.hosted.name || ask.local.slice(2)), cwd: '', hosted: true };
}

async function answer(ask) {
  const share = shares().find((s) => s.local === ask.local && !s.pending) || hostedShare(ask);
  if (!share) return call('answer', { id: ask.id, error: 'that session is not shared any more' });
  if (share.budget && answeredToday(share.local) >= share.budget) {
    record(share, ask, { error: 'daily budget reached' });
    return call('answer', { id: ask.id, error: `busy: ${share.name} has used its ${share.budget} answers for today` });
  }
  const cfg = config();
  const key = `${ask.conv}:${ask.local}`;
  const conv = readJSON(FILES.state, {}).convs?.[key] || { local: ask.local, asker: ask.from, turns: [] };
  if (share.hosted) { conv.fork = null; conv.synced = 0; } // the journal file is rewritten each time: always a fresh replay
  const p = child.plan(conv, share);
  if (p.error) return call('answer', { id: ask.id, error: p.error });
  if (p.retire) child.cleanup(p.retire, share.sessionId);
  const fork = p.fresh ? null : conv.fork;
  const cmd = child.command({ ...conv, fork }, share, ask, p, { cfg, model: share.model || cfg?.model });
  log('answering', ask.id, 'for', share.name, p.fresh ? (p.replay ? 'replay' : 'fork') : `resume (+${p.delta.length} chars)`);
  const r = await child.run(cmd, spawnImpl ? { spawn: spawnImpl } : {});
  if (r.error) {
    log('child error', ask.id, r.error, r.detail || '');
    if (p.fresh) child.cleanup(cmd.session, share.sessionId);
    record(share, ask, { error: r.error });
    return call('answer', { id: ask.id, error: r.error });
  }
  update(FILES.state, {}, (st) => {
    st.convs = st.convs || {};
    st.convs[key] = { ...conv, fork: cmd.session || null, synced: p.end, lastAt: Date.now(), turns: [...conv.turns, { q: ask.question, a: r.answer }].slice(-10) };
  });
  record(share, ask, { answer: r.answer, cost: r.cost, ms: r.ms, how: p.fresh ? (p.replay ? 'replay' : 'fork') : 'resume' });
  await call('answer', { id: ask.id, answer: r.answer });
  log('answered', ask.id, `mode=${p.fresh ? (p.replay ? 'replay' : 'fork') : 'resume'}`, `delta=${p.delta.length}`, `cost=${r.cost ?? '?'}`, `ms=${r.ms}`);
}

// the owner's audit log: every answer (or refusal) that left this machine
function record(share, ask, out) {
  try { fs.appendFileSync(FILES.activity, `${JSON.stringify({ at: Date.now(), agent: share.name, local: share.local, from: ask.from, conv: ask.conv, question: ask.question, ...out })}\n`, { mode: 0o600 }); } catch {}
}
export function activity(limit = 200) {
  try { return fs.readFileSync(FILES.activity, 'utf8').split('\n').filter(Boolean).slice(-limit).map((l) => JSON.parse(l)).reverse(); } catch { return []; }
}
function answeredToday(local) {
  const d = new Date(); d.setHours(0, 0, 0, 0);
  return activity(5000).filter((e) => e.local === local && e.answer && e.at >= d.getTime()).length;
}

// conversations nobody asked in for a while give their child's files back
export function retireIdle(now = Date.now()) {
  const list = shares();
  const old = update(FILES.state, {}, (st) => {
    const out = [];
    for (const [k, c] of Object.entries(st.convs || {})) {
      if (now - (c.lastAt || 0) > child.LIMITS.idleMs || !list.some((s) => s.local === c.local)) { out.push(c); delete st.convs[k]; }
    }
    return out;
  });
  for (const c of old) child.cleanup(c.fork, list.find((s) => s.local === c.local)?.sessionId);
  return old.length;
}

// ---------------------------------------------------------------- my own questions

export function fileAnswers(answers) {
  if (!answers?.length) return;
  const pending = readJSON(FILES.pending, {});
  for (const a of answers) {
    const mine = pending[a.id];
    if (!mine) continue;
    inboxPost({
      type: 'answer', ask: a.id, conv: a.conv, to: mine.session, from: a.agent, question: mine.question,
      ...(a.status === 'answered' ? { text: a.answer } : { error: a.error || 'failed' }),
    });
  }
  update(FILES.pending, {}, (p) => { for (const a of answers) delete p[a.id]; });
}

// ---------------------------------------------------------------- access requests

// Someone asked me for context: every session of mine hears it once, on its next prompt (or `mesh inbox`).
// Someone granted what my session asked for: that session hears it, and the question it asked goes out at once.
export async function syncRequests() {
  if (!config()?.token) return;
  const { incoming = [], outgoing = [] } = await call('requests');
  const seen = readJSON(FILES.state, {}).requests || {};
  const mine = readJSON(FILES.requests, {});
  const next = {};
  for (const r of incoming) {
    next[r.id] = r.status;
    if (r.status !== 'pending' || seen[r.id]) continue;
    inboxPost({ type: 'request', to: '*', until: Date.now() + 24 * 3600_000, id: r.id, from: `@${r.from.handle}`, name: r.from.name, about: r.about, agent: r.agentName, level: r.level });
    log('request in', r.id, 'from', r.from.handle);
  }
  for (const r of outgoing) {
    next[r.id] = r.status;
    if (seen[r.id] === r.status || r.status === 'pending') continue;
    const m = mine[r.id];
    if (!m) continue;
    const owner = r.to.handle;
    if (r.status !== 'granted') { inboxPost({ type: 'request-result', to: m.session, id: r.id, from: `@${owner}`, status: r.status, about: r.about }); continue; }
    let agent = r.agent === '*' ? null : `${r.agentName}@${owner}`;
    if (!agent) {
      try {
        const { agents } = await call('agents');
        const theirs = agents.filter((a) => a.owner === owner && ['read', 'ask'].includes(a.level));
        if (theirs.length === 1) agent = theirs[0].address;
      } catch {}
    }
    if (agent && r.level === 'ask' && m.question !== false) {
      try {
        const a = await call('ask', { agent, question: r.about, from: m.from || 'agent' });
        update(FILES.pending, {}, (p) => { p[a.id] = { session: m.session, agent: a.agent, question: r.about.slice(0, 300), at: Date.now() }; });
        inboxPost({ type: 'request-result', to: m.session, id: r.id, from: `@${owner}`, status: 'granted', level: r.level, agent, about: r.about, asked: true });
        continue;
      } catch (e) { log('ask after grant failed', r.id, e.message); }
    }
    inboxPost({ type: 'request-result', to: m.session, id: r.id, from: `@${owner}`, status: 'granted', level: r.level, agent: agent || `${r.agentName || 'all shared agents'}@${owner}`, about: r.about });
  }
  update(FILES.state, {}, (st) => { st.requests = next; });
  update(FILES.requests, {}, (q) => { for (const id of Object.keys(q)) if (next[id] && next[id] !== 'pending') delete q[id]; });
}

// ---------------------------------------------------------------- loop

export async function pollOnce(wait = TIMING.pollWaitMs) {
  const r = await call('poll', { wait });
  for (const ask of r.asks || []) enqueue(ask);
  fileAnswers(r.answers);
  return r;
}

export async function main({ once = false } = {}) {
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
  const other = Number(readJSON(FILES.pid, 0));
  if (other && other !== process.pid && alive(other)) { log('another daemon runs as', other); return; }
  writeJSON(FILES.pid, process.pid);
  const bye = () => { try { if (Number(readJSON(FILES.pid, 0)) === process.pid) fs.rmSync(FILES.pid); } catch {} };
  process.on('exit', bye);
  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(sig, () => process.exit(0));
  log('daemon up', process.pid);

  let stop = false, emptySince = null;
  const tick = async () => {
    try { await publish(); } catch (e) { log('publish:', e.message); }
    try { await publishLocal(); } catch (e) { log('local:', e.message); }
    try { retireIdle(); } catch {}
    try { await syncRequests(); } catch (e) { log('requests:', e.message); }
    // a team member's worker stays up, so a request for my context reaches me even with nothing shared yet
    if (!config()?.token && !shares().length && !Object.keys(readJSON(FILES.pending, {})).length && idle()) {
      emptySince ??= Date.now();
      if (Date.now() - emptySince > TIMING.idleExitMs) { log('nothing shared or awaited, exiting'); stop = true; }
    } else emptySince = null;
  };
  await tick();
  const t = setInterval(tick, TIMING.publishMs);
  let backoff = 1000, synced = 0;
  while (!stop) {
    try {
      await pollOnce(); backoff = 1000;
      // a poll that returns early may be a request for my context, or an answer to mine: look now, not on the next tick
      if (Date.now() - synced > 2000) { synced = Date.now(); await syncRequests().catch((e) => log('requests:', e.message)); }
    } catch (e) {
      log('poll:', e.message);
      if (e.status === 401) { log('hub no longer knows this member, exiting'); break; }
      await new Promise((r) => setTimeout(r, backoff));
      backoff = Math.min(backoff * 2, 60_000);
    }
    if (once) break;
  }
  clearInterval(t);
  while (!idle()) await new Promise((r) => setTimeout(r, 500));
}
