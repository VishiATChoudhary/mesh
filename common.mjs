// Local state of a machine on the mesh, and the hub client.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const HOME = process.env.MESH_HOME || path.join(os.homedir(), '.synapse-mesh');
export const FILES = {
  config: path.join(HOME, 'config.json'),   // hub, token, team, member
  shares: path.join(HOME, 'shares.json'),   // sessions this machine shares
  state: path.join(HOME, 'state.json'),     // the daemon's conversations and forks
  pending: path.join(HOME, 'pending.json'), // questions my sessions asked, by ask id
  requests: path.join(HOME, 'requests.json'), // access my sessions asked people for, by request id
  token: path.join(HOME, 'token.json'),     // the current Mesh token from Synapse Cloud (cloud mode)
  activity: path.join(HOME, 'activity.jsonl'), // every answer that left this machine: the owner's audit log
  inbox: path.join(HOME, 'inbox.jsonl'),    // answers and notes for my sessions
  cursors: path.join(HOME, 'cursors.json'), // how far each session has read its inbox
  pid: path.join(HOME, 'daemon.pid'),
  log: path.join(HOME, 'daemon.log'),
};
fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });

export function readJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
export function writeJSON(file, value) {
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

// a tiny cross-process lock: the CLI and the daemon both edit these files
export function withLock(file, fn) {
  const lock = `${file}.lock`;
  const until = Date.now() + 5000;
  for (;;) {
    try { fs.mkdirSync(lock); break; } catch {
      try { if (Date.now() - fs.statSync(lock).mtimeMs > 10_000) { fs.rmSync(lock, { recursive: true, force: true }); continue; } } catch {}
      if (Date.now() > until) throw new Error(`${path.basename(file)} is locked`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
  try { return fn(); } finally { fs.rmSync(lock, { recursive: true, force: true }); }
}
export const update = (file, fallback, fn) => withLock(file, () => {
  const v = readJSON(file, fallback);
  const out = fn(v);
  writeJSON(file, v);
  return out;
});

export const config = () => readJSON(FILES.config, null);
export const shares = () => readJSON(FILES.shares, []);

// ---------------------------------------------------------------- hub client

// ---- Synapse Cloud (cloud mode): the sign-in the Synapse app and `synapse login` already keep
export const ACCOUNT = process.env.MESH_SYNAPSE_ACCOUNT || path.join(process.env.SYNAPSE_HOME || path.join(os.homedir(), '.synapse'), 'account.json');
export const DEFAULT_CLOUD = 'https://app.heysynapse.dev';
export function account() {
  const a = readJSON(ACCOUNT, null);
  return a?.token ? { token: a.token, cloud: (process.env.SYNAPSE_CLOUD || a.cloud || DEFAULT_CLOUD).replace(/\/+$/, ''), user: a.user || null } : null;
}
export async function cloud(method, route, body, { acct = account() } = {}) {
  if (!acct) throw new Error('Not signed in to Synapse. Sign in in the Synapse app, or run `synapse login`.');
  const r = await fetch(acct.cloud + route, {
    method, headers: { authorization: `Bearer ${acct.token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10_000),
  });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(out.error || `Synapse Cloud answered ${r.status}`), { status: r.status });
  return out;
}
// a Mesh token lives 5 minutes and lists what my agents may reach; fetched again a minute before it runs out
// maxAge: what an agent does interactively (agents, read, ask) gets a fresh token, so a grant made a moment ago counts;
// the background worker reuses one for its 5-minute life
export async function meshToken({ force = false, maxAge = Infinity } = {}) {
  const t = readJSON(FILES.token, null);
  if (!force && t?.token && t.exp - Date.now() > 60_000 && Date.now() - (t.at || 0) < maxAge) return t.token;
  const r = await cloud('POST', '/v1/mesh/token', {});
  writeJSON(FILES.token, { token: r.token, exp: r.exp, at: Date.now() });
  return r.token;
}

export async function call(route, body = {}, { cfg = config(), hub, timeout } = {}) {
  const base = (hub || cfg?.hub || '').replace(/\/+$/, '');
  if (!base) throw new Error('Not connected yet: `mesh login` (Synapse account) or `mesh team create <name>` / `mesh join <invite>`.');
  const background = ['poll', 'publish', 'answer', 'result'].includes(route);
  const bearer = hub ? null : cfg?.mode === 'cloud' ? await meshToken({ maxAge: background ? Infinity : 0 }) : cfg?.token;
  const r = await fetch(`${base}/v1/${route}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout || ((Number(body.wait) || 0) + 10_000)),
  });
  const out = await r.json().catch(() => ({}));
  // a refusal may only mean my token predates a new grant: fetch a fresh one once and try again
  if ([401, 403, 404].includes(r.status) && cfg?.mode === 'cloud' && !body._retried) { await meshToken({ force: true }); return call(route, { ...body, _retried: true }, { cfg, timeout }); }
  if (!r.ok) throw Object.assign(new Error(out.error || `hub answered ${r.status}`), { status: r.status });
  return out;
}

// invite codes carry the hub address, so joining takes nothing but the code
export const packInvite = (hub, invite) => `mesh:${Buffer.from(JSON.stringify({ h: hub, i: invite })).toString('base64url')}`;
export function unpackInvite(code) {
  const s = String(code || '').trim();
  if (!s.startsWith('mesh:')) throw new Error('That is not a mesh invite (it starts with "mesh:").');
  try { const o = JSON.parse(Buffer.from(s.slice(5), 'base64url').toString('utf8')); if (o.h && o.i) return { hub: o.h, invite: o.i }; } catch {}
  throw new Error('That invite is damaged.');
}

// ---------------------------------------------------------------- inbox

export function inboxPost(entry) {
  fs.appendFileSync(FILES.inbox, `${JSON.stringify({ at: Date.now(), ...entry })}\n`, { mode: 0o600 });
}

// Unread entries for one session. `taken` ask ids were already shown by a waiting `mesh ask`.
// Entries to '*' are for whichever of my sessions looks next (someone asked me for context), until they expire.
export function inboxTake(session, { peek = false } = {}) {
  let lines = [];
  try { lines = fs.readFileSync(FILES.inbox, 'utf8').split('\n').filter(Boolean); } catch { return []; }
  return update(FILES.cursors, {}, (c) => {
    const seen = c[session] || 0;
    const taken = new Set(c._taken || []);
    const out = [];
    lines.forEach((l, i) => {
      if (i < seen) return;
      try {
        const e = JSON.parse(l);
        const mine = e.to === session || (e.to === '*' && (!e.until || e.until > Date.now()));
        if (mine && !(e.ask && taken.has(e.ask))) out.push(e);
      } catch {}
    });
    if (!peek) c[session] = lines.length;
    return out;
  });
}
export function markTaken(askId) {
  update(FILES.cursors, {}, (c) => { c._taken = [...(c._taken || []), askId].slice(-500); });
}

// The environment a background process gets: nothing that ties it to the session that started it.
// A child that kept CLAUDE_CODE_MESSAGING_SOCKET could write into the parent's conversation.
const SESSION_ENV = /^(CLAUDECODE|CLAUDE_CODE_(SESSION_ID|ENTRYPOINT|MESSAGING_SOCKET|MESSAGING_TOKEN|CHILD_SESSION|SESSION_ATTENDED|CHILD_NOTES_DIR|EXECPATH)|CLAUDE_PID|CLAUDE_EFFORT|CODEX_(THREAD_ID|SESSION_ID|COMPANION_SESSION_ID)|SYNAPSE_SESSION|SYNAPSE_AGENT|AI_AGENT)$/;
export function detachedEnv(env = process.env) {
  return Object.fromEntries(Object.entries(env).filter(([k]) => !SESSION_ENV.test(k)));
}
