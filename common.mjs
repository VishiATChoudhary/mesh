// Local state of a machine on the mesh, and the hub client.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const HOME = process.env.MESH_HOME || path.join(os.homedir(), '.mesh');
export const FILES = {
  config: path.join(HOME, 'config.json'),   // hub, token, team, member
  shares: path.join(HOME, 'shares.json'),   // sessions this machine shares
  state: path.join(HOME, 'state.json'),     // the daemon's conversations and forks
  pending: path.join(HOME, 'pending.json'), // questions my sessions asked, by ask id
  requests: path.join(HOME, 'requests.json'), // access my sessions asked people for, by request id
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

export const NOT_CONNECTED = 'Not connected yet: start a team with `mesh team create <name>`, or join one with `mesh join <invite>`.';

export async function call(route, body = {}, { cfg = config(), hub, timeout } = {}) {
  const base = (hub || cfg?.hub || '').replace(/\/+$/, '');
  if (!base) throw new Error(NOT_CONNECTED);
  if (!hub && cfg?.mode === 'cloud') throw new Error(`This copy of Mesh was set up with an older sign-in that Mesh no longer uses. ${NOT_CONNECTED.replace(/^Not connected yet: /, '')}`);
  const bearer = hub ? null : cfg?.token;
  let r;
  try {
    r = await fetch(`${base}/v1/${route}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeout || ((Number(body.wait) || 0) + 10_000)),
    });
  } catch (e) {
    // Codex runs commands in a sandbox without network unless a rule or an approval lets them out
    if (process.env.CODEX_SANDBOX_NETWORK_DISABLED === '1') throw new Error("Codex's sandbox blocks the network for this command. Run it again with escalated permissions (outside the sandbox), or run `mesh install-skill` once so Codex lets mesh through.");
    if (e.name === 'TimeoutError') throw e;
    throw new Error(`Cannot reach the Mesh hub at ${base} (${e.cause?.code || e.message}).`);
  }
  const out = await r.json().catch(() => ({}));
  // a refusal may only mean my token predates a new grant: fetch a fresh one once and try again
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
const SESSION_ENV = /^(CLAUDECODE|CLAUDE_CODE_(SESSION_ID|ENTRYPOINT|MESSAGING_SOCKET|MESSAGING_TOKEN|CHILD_SESSION|SESSION_ATTENDED|CHILD_NOTES_DIR|EXECPATH)|CLAUDE_PID|CLAUDE_EFFORT|CODEX_(THREAD_ID|SESSION_ID|COMPANION_SESSION_ID|SANDBOX|SANDBOX_NETWORK_DISABLED|TOOL_CALL_ID|CI)|OPENCODE_SESSION_ID|SYNAPSE_SESSION|SYNAPSE_AGENT|AI_AGENT)$/;
export function detachedEnv(env = process.env) {
  return Object.fromEntries(Object.entries(env).filter(([k]) => !SESSION_ENV.test(k)));
}
