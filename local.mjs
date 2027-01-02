// The agent sessions on this machine: every Claude Code, Codex, OpenCode, Antigravity, Cursor and Grok Bot session
// (and every journal an agent Mesh cannot read keeps with `mesh log`) that
// changed lately, found on disk and only read. Nothing here talks to the hub: what is on this machine stays here.
import fs from 'node:fs';
import path from 'node:path';
import { CLAUDE_HOME, CODEX_HOME, OPENCODE_DB, AGY_HOME, CURSOR_HOME, grokbotBots, JOURNALS, readSince, format, search, transcriptMtime } from './transcript.mjs';

const DAY = 24 * 3600_000;
const one = (s, n = 90) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const mtime = (f) => { let m = 0; for (const x of [f, `${f}-wal`]) { try { m = Math.max(m, fs.statSync(x).mtimeMs); } catch {} } return m; };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// the first and last `bytes` of a file, as text
function ends(file, bytes = 96 << 10) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    const read = (at, n) => { const b = Buffer.alloc(n); fs.readSync(fd, b, 0, n, at); return b.toString('utf8'); };
    const head = read(0, Math.min(size, bytes));
    return { head, tail: size > bytes ? read(Math.max(bytes, size - bytes * 4), Math.min(bytes * 4, size - bytes)) : '', size };
  } catch { return { head: '', tail: '', size: 0 }; } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch {} }
}
const lastMatch = (re, ...texts) => { let hit = null; for (const t of texts) for (const m of t.matchAll(re)) hit = m[1]; return hit; };
const unjson = (s) => { try { return JSON.parse(`"${s}"`); } catch { return s; } };

function claudeSessions(since) {
  const out = [];
  const root = path.join(CLAUDE_HOME, 'projects');
  let dirs = [];
  try { dirs = fs.readdirSync(root); } catch { return out; }
  for (const d of dirs) {
    let files = [];
    try { files = fs.readdirSync(path.join(root, d)).filter((f) => f.endsWith('.jsonl') && UUID.test(f.slice(0, -6))); } catch { continue; }
    for (const f of files) {
      const file = path.join(root, d, f), at = mtime(file);
      if (at < since) continue;
      const { head, tail } = ends(file);
      if (/"entrypoint":"sdk-cli"/.test(head) && /mesh background copy|You are a background copy of/.test(head + tail)) continue; // Mesh's own children
      const cwd = unjson(lastMatch(/"cwd":"((?:[^"\\]|\\.)*)"/g, head) || '');
      const title = unjson(lastMatch(/"(?:customTitle|aiTitle)":"((?:[^"\\]|\\.)*)"/g, head, tail) || '');
      out.push({ kind: 'claude', id: f.slice(0, -6), transcript: file, cwd, at, title });
    }
  }
  return out;
}

function codexSessions(since) {
  const out = [];
  const walk = (dir, depth) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory() && depth > 0) { try { if (fs.statSync(p).mtimeMs >= since - DAY) walk(p, depth - 1); } catch {} continue; }
      if (!e.isFile() || !e.name.endsWith('.jsonl')) continue;
      const at = mtime(p);
      if (at < since) continue;
      const id = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i.exec(e.name)?.[1];
      if (!id) continue;
      const { head } = ends(p, 32 << 10);
      if (/"originator":"codex_exec"/.test(head) && /background copy of/.test(head)) continue; // Mesh's own children
      const cwd = unjson(lastMatch(/"cwd":"((?:[^"\\]|\\.)*)"/g, head.split('\n')[0] || '') || '');
      out.push({ kind: 'codex', id, transcript: p, cwd, at, title: '' });
    }
  };
  walk(path.join(CODEX_HOME, 'sessions'), 3);
  return out;
}

async function opencodeSessions(since) {
  if (!fs.existsSync(OPENCODE_DB)) return [];
  let DB;
  try { ({ DatabaseSync: DB } = await import('node:sqlite')); } catch { return []; }
  let db;
  try { db = new DB(OPENCODE_DB, { readOnly: true }); } catch { return []; }
  const out = [];
  try {
    for (const table of ['session_v2', 'session']) {
      try {
        for (const r of db.prepare(`SELECT id, directory, title, time_updated FROM ${table} WHERE parent_id IS NULL AND time_updated >= ? ORDER BY time_updated DESC LIMIT 200`).all(since)) {
          out.push({ kind: 'opencode', id: r.id, transcript: `${OPENCODE_DB}#${r.id}`, cwd: r.directory || '', at: Number(r.time_updated), title: r.title || '' });
        }
        break;
      } catch {}
    }
  } finally { try { db.close(); } catch {} }
  return out;
}

function fileSessions(kind, dirs, since) {
  const out = [];
  for (const { dir, file, id } of dirs) {
    const p = path.join(dir, file), at = mtime(p);
    if (at >= since) out.push({ kind, id, transcript: p, cwd: '', at, title: '' });
  }
  return out;
}
function antigravitySessions(since) {
  const found = [];
  for (const home of ['antigravity-cli', 'antigravity', 'antigravity-ide'].map((d) => path.join(AGY_HOME, d, 'conversations'))) {
    let files = [];
    try { files = fs.readdirSync(home).filter((f) => f.endsWith('.db')); } catch { continue; }
    for (const f of files) found.push({ dir: home, file: f, id: f.slice(0, -3) });
  }
  return fileSessions('antigravity', found, since);
}
function cursorSessions(since) {
  const found = [];
  const root = path.join(CURSOR_HOME, 'chats');
  let hashes = [];
  try { hashes = fs.readdirSync(root); } catch { return []; }
  for (const h of hashes) {
    let ids = [];
    try { ids = fs.readdirSync(path.join(root, h)); } catch { continue; }
    for (const id of ids) found.push({ dir: path.join(root, h, id), file: 'store.db', id });
  }
  return fileSessions('cursor', found, since);
}

// Grok Bot: each bot is a session, named after the bot (it has no folder)
function grokbotSessions(since) {
  return grokbotBots().map((b) => ({ kind: 'grokbot', id: b.id, transcript: b.transcript, cwd: '', project: b.name, at: mtime(b.transcript), title: b.name })).filter((s) => s.at >= since);
}

// journals: what agents Mesh cannot read wrote down themselves (`mesh log`), one per agent
function journalSessions(since) {
  let files = [];
  try { files = fs.readdirSync(JOURNALS).filter((f) => f.endsWith('.jsonl')); } catch { return []; }
  return files.map((f) => ({ kind: 'journal', id: f.slice(0, -6), transcript: path.join(JOURNALS, f), cwd: '', project: f.slice(2, -6), at: mtime(path.join(JOURNALS, f)), title: `${f.slice(2, -6)} journal` })).filter((s) => s.at >= since);
}

// the first thing asked and the last, for a session without a title of its own
function asks(s) {
  const { messages } = readSince(s.transcript, s.kind, 0, 4 << 20);
  const users = messages.filter((m) => m.role === 'user' && !/^<(task-notification|bash-|local-command|command-)/.test(m.text.trim()));
  return { first: one(users[0]?.text, 140), last: one(users.at(-1)?.text, 140), messages };
}

// Every session changed in the last `days`, newest first. `query` keeps those whose title, folder, kind or
// conversation mention every word of it.
const SCANS = { claude: claudeSessions, codex: codexSessions, opencode: opencodeSessions, antigravity: antigravitySessions, cursor: cursorSessions, grokbot: grokbotSessions, journal: journalSessions };
async function scan(days, kinds = Object.keys(SCANS)) {
  const since = Date.now() - days * DAY;
  const all = (await Promise.all(kinds.map((k) => SCANS[k](since)))).flat();
  return all.sort((a, b) => b.at - a.at);
}

// Light: what the background worker lists on the web every few seconds. No transcript is read; a title is only
// worked out (and cached by when the session last changed) when `titles` is on.
const titleCache = new Map();
export async function activeSessions({ days = 1, limit = 60, kinds = ['claude', 'codex', 'antigravity', 'grokbot', 'journal'], titles = false } = {}) {
  const list = (await scan(days, kinds)).slice(0, limit);
  for (const s of list) {
    s.project = s.cwd ? path.basename(s.cwd) : s.project || '';
    if (!titles) { s.title = ''; continue; }
    const key = `${s.id}:${s.at}`;
    if (!s.title) s.title = titleCache.get(key) ?? asks(s).first;
    titleCache.set(key, s.title);
  }
  if (titleCache.size > 500) titleCache.clear();
  return list;
}

// a two-word name for a session put on the Mesh from the web: from its title, else its kind and folder
const FILLER = new Set('a an the this that is are to of in on at for with and or by from it my our your we i session agent add use new make please can you'.split(' '));
export const nameFor = (s) => {
  const words = (String(s.title || '').toLowerCase().match(/[a-z0-9]+/g) || []).filter((w) => w.length > 1 && !FILLER.has(w)).slice(0, 2);
  return (words.length ? words.join('-') : `${s.kind}-${s.project || 'session'}`).replace(/[^a-z0-9._-]+/g, '-').slice(0, 40);
};
export async function listSessions({ days = 7, query = '', limit = 30, self = null } = {}) {
  const all = await scan(days);
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  const out = [];
  for (const s of all) {
    if (out.length >= limit) break;
    const a = asks(s);
    s.title ||= a.first;
    s.last = a.last;
    s.project = s.cwd ? path.basename(s.cwd) : s.project || '';
    s.self = Boolean(self && s.id === self);
    if (words.length) {
      const hay = `${s.title} ${s.cwd} ${s.kind} ${s.id} ${a.messages.map((m) => m.text).join(' ')}`.toLowerCase();
      if (!words.every((w) => hay.includes(w))) continue;
    }
    out.push(s);
  }
  return out;
}

// one session by its id or the start of it (at least 4 characters), from the last 30 days
export async function findSession(ref) {
  const r = String(ref || '').trim().toLowerCase();
  if (r.length < 4) throw new Error('give the session id from `mesh local`, at least its first 4 characters');
  const hits = (await scan(30)).filter((s) => s.id.toLowerCase().startsWith(r));
  if (!hits.length) throw new Error(`no session on this machine starts with ${r} (\`mesh local\` lists them)`);
  if (hits.length > 1) throw new Error(`${hits.length} sessions start with ${r}: give more of the id`);
  const s = hits[0];
  s.project = s.cwd ? path.basename(s.cwd) : s.project || '';
  s.title ||= asks(s).first;
  return s;
}

// a session's recent work, or the parts that mention `query`
export function readLocal(s, { query = '', budget = 12_000 } = {}) {
  const { messages } = readSince(s.transcript, s.kind, 0, 8 << 20);
  return query ? search(messages, query, budget) : format(messages, budget, 1500);
}

export const ago = (t, now = Date.now()) => {
  const m = Math.max(0, Math.round((now - t) / 60_000));
  return m < 1 ? 'now' : m < 60 ? `${m}m ago` : m < 48 * 60 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`;
};
export const shortId = (id) => String(id).slice(0, 8);
