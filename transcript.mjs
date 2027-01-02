// Read a coding agent's session transcript without touching it. Everything here is read-only:
// the parent session's files are never opened for writing.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const HOME = os.homedir();
export const CLAUDE_HOME = process.env.MESH_CLAUDE_HOME || path.join(HOME, '.claude');
export const CODEX_HOME = process.env.MESH_CODEX_HOME || path.join(HOME, '.codex');
export const OPENCODE_DB = process.env.MESH_OPENCODE_DB || path.join(process.env.XDG_DATA_HOME || path.join(HOME, '.local', 'share'), 'opencode', 'opencode.db');
// Antigravity keeps its data under ~/.gemini (the folder name is a leftover; Gemini CLI itself is gone)
export const AGY_HOME = process.env.MESH_AGY_HOME || path.join(HOME, '.gemini');
export const CURSOR_HOME = process.env.MESH_CURSOR_HOME || path.join(HOME, '.cursor');
// Grok Bot (the xAI desktop app) keeps a copy of each bot's conversation in its app data, one JSON file per bot
export const GROKBOT_HOME = process.env.MESH_GROKBOT_HOME || path.join(HOME, ...(process.platform === 'darwin' ? ['Library', 'Application Support'] : ['.config']), 'Grok Bot');
// Agents Mesh cannot read (apps that keep their sessions in the cloud: Muse, Instinct, ...) write their own notes
// on what they do with `mesh log` or the mesh_log tool; that journal is the session Mesh shares for them.
export const JOURNALS = path.join(process.env.MESH_HOME || path.join(HOME, '.mesh'), 'journals');
export const journalId = (name) => `j-${String(name || '').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'agent'}`;
export function journalAdd(name, text, role = 'assistant') {
  const t = String(text ?? '').trim().slice(0, 20_000);
  if (!t) throw new Error('nothing to log');
  fs.mkdirSync(JOURNALS, { recursive: true, mode: 0o700 });
  const file = path.join(JOURNALS, `${journalId(name)}.jsonl`);
  fs.appendFileSync(file, `${JSON.stringify({ role: role === 'user' ? 'user' : 'assistant', text: t, ts: new Date().toISOString() })}\n`, { mode: 0o600 });
  return file;
}
const AGY_HOMES = () => ['antigravity-cli', 'antigravity', 'antigravity-ide'].map((d) => path.join(AGY_HOME, d));
// Every kind of agent whose sessions Mesh can share. Claude sessions are forked; the others are replayed.
export const KINDS = ['claude', 'codex', 'opencode', 'antigravity', 'cursor', 'grokbot', 'journal'];
export const KIND_NAMES = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode', antigravity: 'Antigravity', cursor: 'Cursor', grokbot: 'Grok Bot', journal: 'Agent journal' };

const clip = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);

// ---------------------------------------------------------------- locating

// The session the current shell belongs to. Claude Code, Codex (CLI, app, and the apps that run it, like T3) and
// OpenCode export their session id to the commands they run. Antigravity and Cursor's agent do not, so
// for those the agent is found among this command's parent processes and its newest session in this folder is taken.
export function currentSession(env = process.env, nearest = null) {
  const found = [];
  if (env.CLAUDE_CODE_SESSION_ID) found.push({ kind: 'claude', sessionId: env.CLAUDE_CODE_SESSION_ID });
  const codex = env.CODEX_THREAD_ID || env.CODEX_SESSION_ID;
  if (codex) found.push({ kind: 'codex', sessionId: codex });
  if (env.OPENCODE_SESSION_ID) found.push({ kind: 'opencode', sessionId: env.OPENCODE_SESSION_ID });
  if (found.length < 2) return found[0] || null;
  // One agent started from another's terminal inherits its session id too: the nearest agent up the process
  // tree is the one running this command.
  const kind = (nearest || parentAgent)()?.kind;
  return found.find((s) => s.kind === kind) || found[0];
}

// The agent this command runs under, from the process tree: { kind, pid, cwd } or null.
const AGENT_PROGRAMS = [
  ['opencode', /(^|\/)\.?opencode(\s|$)/],
  ['antigravity', /(^|\/)(agy|antigravity)(\s|$)|antigravity-cli|Antigravity\.app|language_server_macos/i],
  ['cursor', /(^|\/)cursor-agent(\s|$)|cursor-agent\/|\.local\/share\/cursor-agent/],
  ['codex', /(^|\/)codex(\s|$)|@openai\/codex/],
  ['claude', /(^|\/)claude(\s|$)|@anthropic-ai\/claude-code/],
  ['grokbot', /Grok Bot( Helper)?\.app\//],
];
export function parentAgent(pid = process.pid) {
  let rows;
  try { rows = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,args='], { encoding: 'utf8', maxBuffer: 8 << 20, timeout: 3000 }); } catch { return null; }
  const procs = new Map();
  for (const l of rows.split('\n')) { const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l); if (m) procs.set(+m[1], { ppid: +m[2], args: m[3] }); }
  for (let p = procs.get(pid)?.ppid, hops = 0; p > 1 && hops < 30; p = procs.get(p)?.ppid, hops++) {
    const args = procs.get(p)?.args || '';
    const hit = AGENT_PROGRAMS.find(([, re]) => re.test(args));
    if (hit) return { kind: hit[0], pid: p, cwd: cwdOf(p) };
  }
  return null;
}
function cwdOf(pid) {
  try {
    const out = execFileSync('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'], { encoding: 'utf8', timeout: 3000 });
    return out.split('\n').find((l) => l.startsWith('n'))?.slice(1) || null;
  } catch { return null; }
}
function openFiles(pid) {
  try { return execFileSync('lsof', ['-p', String(pid), '-Fn'], { encoding: 'utf8', timeout: 4000, maxBuffer: 8 << 20 }).split('\n').filter((l) => l.startsWith('n')).map((l) => l.slice(1)); } catch { return []; }
}

// The session of the agent this command runs under, with its transcript: { kind, sessionId, transcript } or null.
export function detectSession(env = process.env, cwd = process.cwd()) {
  const s = currentSession(env);
  if (s) return { ...s, transcript: locate(s.kind, s.sessionId, cwd) };
  const agent = parentAgent();
  if (!agent || agent.kind === 'claude' || agent.kind === 'codex') return null;
  const dirs = [...new Set([cwd, agent.cwd, gitRoot(cwd)].filter(Boolean))];
  const found = newestSession(agent.kind, dirs, agent.pid);
  return found ? { kind: agent.kind, ...found } : null;
}
function gitRoot(cwd) {
  try { return execFileSync('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null; } catch { return null; }
}
const mtime = (f) => { let m = 0; for (const x of [f, `${f}-wal`]) { try { m = Math.max(m, fs.statSync(x).mtimeMs); } catch {} } return m; };

// The newest session of a kind in one of these folders.
export function newestSession(kind, dirs, pid) {
  if (kind === 'opencode') {
    const db = openDb(OPENCODE_DB);
    if (!db) return null;
    let best = null;
    try {
      for (const table of ['session_v2', 'session']) for (const d of dirs) {
        try {
          const row = db.prepare(`SELECT id, time_updated FROM ${table} WHERE directory = ? AND parent_id IS NULL ORDER BY time_updated DESC LIMIT 1`).get(d);
          if (row && (!best || row.time_updated > best.time_updated)) best = row;
        } catch {}
      }
    } finally { try { db.close(); } catch {} }
    return best ? { sessionId: best.id, transcript: `${OPENCODE_DB}#${best.id}` } : null;
  }
  if (kind === 'antigravity') {
    // agy holds presence/<conversation>.lock while a conversation is open; the IDE: its newest conversation
    const lock = pid && openFiles(pid).map((f) => /antigravity[\w-]*\/presence\/([\w-]+)\.lock$/.exec(f)).find(Boolean);
    if (lock) { const p = locate('antigravity', lock[1]); if (p) return { sessionId: lock[1], transcript: p }; }
    let best = null;
    for (const home of AGY_HOMES()) {
      const dir = path.join(home, 'conversations');
      let files = [];
      try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.db')); } catch { continue; }
      for (const f of files) { const p = path.join(dir, f), m = mtime(p); if (!best || m > best.m) best = { p, m }; }
    }
    return best ? { sessionId: path.basename(best.p, '.db'), transcript: best.p } : null;
  }
  if (kind === 'cursor') {
    let best = null;
    for (const d of dirs) {
      const dir = path.join(CURSOR_HOME, 'chats', crypto.createHash('md5').update(d).digest('hex'));
      let ids = [];
      try { ids = fs.readdirSync(dir); } catch { continue; }
      for (const id of ids) { const p = path.join(dir, id, 'store.db'), m = mtime(p); if (m && (!best || m > best.m)) best = { p, m, id }; }
    }
    return best ? { sessionId: best.id, transcript: best.p } : null;
  }
  return null;
}
// When the transcript last changed (SQLite stores write to their -wal file first).
export function transcriptMtime(transcript) {
  return mtime(String(transcript || '').replace(/#[^/]*$/, ''));
}

export function locate(kind, sessionId, cwd = process.cwd()) {
  if (!sessionId || /[\\/]/.test(sessionId)) return null;
  if (kind === 'claude') {
    const projects = path.join(CLAUDE_HOME, 'projects');
    const direct = path.join(projects, cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${sessionId}.jsonl`);
    if (fs.existsSync(direct)) return direct;
    try {
      for (const d of fs.readdirSync(projects)) {
        const p = path.join(projects, d, `${sessionId}.jsonl`);
        if (fs.existsSync(p)) return p;
      }
    } catch {}
    return null;
  }
  if (kind === 'codex') return findFile(path.join(CODEX_HOME, 'sessions'), (n) => n.endsWith(`${sessionId}.jsonl`), 4);
  if (kind === 'opencode') {
    const db = openDb(OPENCODE_DB);
    if (!db) return null;
    try {
      for (const table of ['session_v2', 'session']) { try { if (db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(sessionId)) return `${OPENCODE_DB}#${sessionId}`; } catch {} }
    } finally { try { db.close(); } catch {} }
    return null;
  }
  if (kind === 'antigravity') {
    for (const home of AGY_HOMES()) { const p = path.join(home, 'conversations', `${sessionId}.db`); if (fs.existsSync(p)) return p; }
    return null;
  }
  if (kind === 'journal') { const p = path.join(JOURNALS, `${sessionId}.jsonl`); return fs.existsSync(p) ? p : null; }
  if (kind === 'grokbot') return grokbotBots().find((b) => b.id === sessionId)?.transcript || null;
  if (kind === 'cursor') {
    let dirs = [];
    try { dirs = fs.readdirSync(path.join(CURSOR_HOME, 'chats')); } catch { return null; }
    for (const d of dirs) { const p = path.join(CURSOR_HOME, 'chats', d, sessionId, 'store.db'); if (fs.existsSync(p)) return p; }
    return null;
  }
  return null;
}

function findFile(dir, match, depth) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
  for (const e of entries) if (e.isFile() && match(e.name)) return path.join(dir, e.name);
  if (depth <= 0) return null;
  for (const e of entries.filter((x) => x.isDirectory()).sort((a, b) => b.name.localeCompare(a.name))) {
    const hit = findFile(path.join(dir, e.name), match, depth - 1);
    if (hit) return hit;
  }
  return null;
}

// ---------------------------------------------------------------- parsing

const NOISE = /^(<command-name>|<local-command-stdout>|<system-reminder>|Caveat:|\[Request interrupted|<environment_context>|<user_instructions>|# AGENTS\.md|<permissions instructions>|<session_context>)/;

function toolLine(name, input) {
  const i = typeof input === 'object' && input ? input : { command: String(input || '') };
  let what = i.description || i.command || i.cmd || i.file_path || i.path || i.pattern || i.url || '';
  if (Array.isArray(what)) what = what.join(' ');
  return `[${name}${what ? `: ${clip(String(what).replace(/\s+/g, ' '), 120)}` : ''}]`;
}

export function claudeMessage(e) {
  if (e.isMeta || e.isSidechain || e.isCompactSummary) return null;
  const content = e.message?.content;
  if (e.type === 'user') {
    const parts = typeof content === 'string' ? [content]
      : Array.isArray(content) ? content.filter((b) => b.type === 'text').map((b) => b.text) : [];
    const text = parts.filter((t) => !NOISE.test(t.trim())).join('\n').trim();
    return text ? { role: 'user', text, ts: e.timestamp } : null;
  }
  if (e.type === 'assistant' && Array.isArray(content)) {
    const parts = [];
    for (const b of content) {
      if (b.type === 'text' && b.text.trim()) parts.push(b.text.trim());
      if (b.type === 'tool_use') parts.push(toolLine(b.name, b.input));
    }
    return parts.length ? { role: 'assistant', text: parts.join('\n'), ts: e.timestamp } : null;
  }
  return null;
}

export function codexMessage(e) {
  const p = e.payload || {};
  if (e.type !== 'response_item') return null;
  if (p.type === 'message' && (p.role === 'user' || p.role === 'assistant')) {
    const text = (p.content || []).map((c) => c.text || '').join('\n').trim();
    return text && !NOISE.test(text) ? { role: p.role, text, ts: e.timestamp } : null;
  }
  if (p.type === 'function_call' || p.type === 'custom_tool_call') {
    let input = p.arguments || p.input || '';
    try { input = JSON.parse(input); } catch {}
    return { role: 'assistant', text: toolLine(p.name, input), ts: e.timestamp };
  }
  return null;
}

const journalMessage = (e) => (typeof e.text === 'string' && e.text ? { role: e.role === 'user' ? 'user' : 'assistant', text: e.text, ts: e.ts } : null);
const PARSERS = { claude: claudeMessage, codex: codexMessage, journal: journalMessage };

// SQLite stores (OpenCode, Antigravity, Cursor) open read-only through node:sqlite, no dependency.
function openDb(file) {
  try { return fs.existsSync(file) ? new (process.getBuiltinModule('node:sqlite').DatabaseSync)(file, { readOnly: true }) : null; } catch { return null; }
}
const fromIndex = (all, from) => ({ messages: all.slice(Math.min(from || 0, all.length)), end: all.length });

// OpenCode: one opencode.db for every session; the transcript is "<db>#<session id>". Version 2 keeps typed
// messages with their content inline (session_message), version 1 splits messages and parts.
function readOpenCode(transcript, from) {
  const at = transcript.lastIndexOf('#');
  const file = transcript.slice(0, at), id = transcript.slice(at + 1);
  const db = at > 0 ? openDb(file) : null;
  if (!db) return { messages: [], end: from, missing: true };
  const all = [];
  try {
    let v2 = false;
    try { v2 = !!db.prepare('SELECT 1 FROM session_v2 WHERE id = ?').get(id); } catch {}
    const parts = new Map();
    if (!v2) for (const r of db.prepare('SELECT message_id, data FROM part WHERE session_id = ? ORDER BY time_created, id').all(id)) {
      if (!parts.has(r.message_id)) parts.set(r.message_id, []);
      try { parts.get(r.message_id).push(JSON.parse(r.data)); } catch {}
    }
    const rows = db.prepare(v2
      ? 'SELECT type, time_created, data FROM session_message WHERE session_id = ? ORDER BY seq'
      : 'SELECT id, time_created, data FROM message WHERE session_id = ? ORDER BY time_created, id').all(id);
    for (const r of rows) {
      let d; try { d = JSON.parse(r.data); } catch { continue; }
      const role = v2 ? r.type : d.role;
      const ps = v2 ? d.content || [] : parts.get(r.id) || [];
      const text = (v2 && role === 'user' ? d.text || '' : ps.filter((x) => x.type === 'text' && !x.synthetic && !x.ignored).map((x) => x.text || '').join('\n')).trim();
      const ts = new Date(r.time_created).toISOString();
      if (role === 'user') { if (text && !NOISE.test(text)) all.push({ role, text, ts }); continue; }
      if (role !== 'assistant') continue;
      const tools = ps.filter((x) => x.type === 'tool').map((x) => toolLine(v2 ? x.name : x.tool, x.state?.input));
      if (text || tools.length) all.push({ role, text: [text, ...tools].filter(Boolean).join('\n'), ts });
    }
  } catch {} finally { try { db.close(); } catch {} }
  return fromIndex(all, from);
}

// Antigravity keeps each conversation as SQLite of protobuf steps. Step 14 is a prompt (text at 19.2), step 15 the
// model's turn (reply at 20.1, tool calls at 20.7: name 2, JSON arguments 3); a step's time is at metadata 1.1.
function pbFields(buf) {
  const out = []; let i = 0;
  const varint = () => { let r = 0, m = 1; for (;;) { const b = buf[i++]; if (b === undefined) throw new Error('pb'); r += (b & 0x7f) * m; m *= 128; if (!(b & 0x80)) return r; } };
  try {
    while (i < buf.length) {
      const key = varint(), f = Math.floor(key / 8), wt = key & 7;
      if (wt === 0) out.push([f, varint()]);
      else if (wt === 2) { const n = varint(); out.push([f, buf.subarray(i, i + n)]); i += n; }
      else if (wt === 1) i += 8; else if (wt === 5) i += 4; else break;
    }
  } catch {}
  return out;
}
const pbAt = (buf, ...fields) => {
  let level = [buf];
  for (const f of fields) level = level.flatMap((b) => (Buffer.isBuffer(b) ? pbFields(b).filter(([n]) => n === f).map(([, v]) => v) : []));
  return level;
};
const pbText = (buf, ...fields) => { const v = pbAt(buf, ...fields)[0]; return Buffer.isBuffer(v) ? v.toString('utf8') : ''; };
function agyTool(call) {
  let a = {}; try { a = JSON.parse(pbText(call, 3) || '{}'); } catch {}
  return toolLine(pbText(call, 2) || 'tool', { command: a.CommandLine, file_path: a.AbsolutePath || a.TargetFile || a.File, url: a.Url, pattern: a.Query || a.Pattern, description: a.toolSummary });
}
function readAntigravity(file, from) {
  const db = openDb(file);
  if (!db) return { messages: [], end: from, missing: true };
  try {
    const all = [];
    for (const r of db.prepare('SELECT idx, step_type, metadata, step_payload FROM steps WHERE step_type IN (14, 15) ORDER BY idx').all()) {
      const body = Buffer.from(r.step_payload || []), secs = pbAt(Buffer.from(r.metadata || []), 1, 1)[0];
      const ts = typeof secs === 'number' ? new Date(secs * 1000).toISOString() : undefined;
      if (r.step_type === 14) { const t = pbText(body, 19, 2).trim(); if (t) all.push({ role: 'user', text: t, ts }); continue; }
      const t = pbText(body, 20, 1).trim(), tools = pbAt(body, 20, 7).map(agyTool);
      if (t || tools.length) all.push({ role: 'assistant', text: [t, ...tools].filter(Boolean).join('\n'), ts });
    }
    return fromIndex(all, from);
  } catch { return { messages: [], end: from }; } finally { try { db.close(); } catch {} }
}

// Cursor's agent: each chat is a store.db of content-addressed blobs. meta holds (hex JSON) the root blob, whose
// protobuf starts with the 32-byte ids of the message blobs in order; each message is JSON.
function readCursor(file, from) {
  const db = openDb(file);
  if (!db) return { messages: [], end: from, missing: true };
  const all = [];
  try {
    const meta = JSON.parse(Buffer.from(db.prepare('SELECT value FROM meta LIMIT 1').get().value, 'hex').toString());
    const get = db.prepare('SELECT data FROM blobs WHERE id = ?');
    const root = get.get(meta.latestRootBlobId)?.data;
    const refs = [];
    for (let i = 0; root && i + 34 <= root.length && root[i] === 0x0a && root[i + 1] === 32; i += 34) refs.push(Buffer.from(root.subarray(i + 2, i + 34)).toString('hex'));
    for (const ref of refs) {
      let m; try { m = JSON.parse(Buffer.from(get.get(ref).data).toString()); } catch { continue; }
      const parts = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : Array.isArray(m.content) ? m.content : [];
      const t = parts.filter((x) => x.type === 'text').map((x) => x.text || '').join('\n').trim();
      if (m.role === 'user') {
        const q = /<user_query>([\s\S]*?)<\/user_query>/.exec(t)?.[1].trim();
        const u = q ?? (t.startsWith('<') ? '' : t);
        if (u) all.push({ role: 'user', text: u });
      } else if (m.role === 'assistant') {
        const tools = parts.filter((x) => x.type === 'tool-call').map((x) => toolLine(x.toolName, x.args));
        if (t || tools.length) all.push({ role: 'assistant', text: [t, ...tools].filter(Boolean).join('\n') });
      }
    }
  } catch {} finally { try { db.close(); } catch {} }
  return fromIndex(all, from);
}

// Grok Bot: the app's own store is a folder of JSON files named by the base32 of their key. A bot's conversation
// is "…transcript.replicas.<bot id>", the bots' names are in "…roster.last-roster". Each bot is one session.
const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
function unbase32(s) {
  const out = []; let bits = 0, v = 0;
  for (const c of s.toLowerCase()) { const i = B32.indexOf(c); if (i < 0) return ''; v = (v << 5) | i; bits += 5; if (bits >= 8) { bits -= 8; out.push((v >> bits) & 255); } }
  return Buffer.from(out).toString('utf8');
}
// every bot with a conversation on this machine: { id, name, transcript }
export function grokbotBots(home = GROKBOT_HOME) {
  const dir = path.join(home, 'sand-client-persistence');
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.blob')); } catch { return []; }
  const names = new Map(), bots = [];
  for (const f of files) {
    const key = unbase32(f.slice(0, -5));
    const id = /\.transcript\.replicas\.([0-9a-f-]{36})$/.exec(key)?.[1];
    if (id) bots.push({ id, transcript: path.join(dir, f) });
    else if (key.endsWith('.roster.last-roster')) {
      try { for (const r of JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).value.rows) names.set(r.id, String(r.name || '')); } catch {}
    }
  }
  return bots.map((b) => ({ ...b, name: names.get(b.id) || '' }));
}
// What the bot showed that is not plain text, in a line. Values the user typed into a form or a secret prompt are
// not in the store, and are not looked for.
function grokbotCard(m) {
  const t = m.type;
  if (t === 'widget') return [m.widget?.prompt, ...(m.widget?.options || []).map((o) => `- ${o?.label ?? o?.value ?? o}`)].filter(Boolean).join('\n');
  if (t === 'attachment') return `[file: ${m.file_name || m.alt || 'attachment'}]`;
  if (t === 'email-draft') return `[email draft to ${[].concat(m.draft?.to || []).join(', ')}: ${m.draft?.subject || ''}]\n${m.draft?.body || ''}`;
  if (t === 'phone-call') return `[phone call with ${m.call?.name || m.call?.toDisplay || '?'}: ${m.summary || m.call?.status || ''}]`;
  if (t === 'user-form') return `[asks the user: ${m.formRequest?.title || 'a form'}]`;
  if (t === 'secret-request') return `[asks the user for: ${m.secretRequest?.label || 'a secret'}]`;
  if (t === 'auto-review-approval') return `[asks approval: ${m.approval?.summary || ''}]`;
  if (t === 'connector') return `[connect ${m.connector || 'an app'}]`;
  return t ? `[${t}]` : '';
}
function readGrokbot(file, from) {
  let entries;
  try { entries = JSON.parse(fs.readFileSync(file, 'utf8')).value.entries; } catch { return { messages: [], end: from, missing: !fs.existsSync(file) }; }
  const all = [];
  for (const e of Array.isArray(entries) ? entries : []) {
    const ts = e.timestampMs ? new Date(e.timestampMs).toISOString() : undefined;
    const add = (role, text) => { const t = String(text ?? '').trim(); if (t) all.push({ role, text: t, ts }); };
    if (e.kind === 'message') add(e.role === 'user' ? 'user' : 'assistant', e.content);
    else if (e.kind === 'send-message') {
      const m = e.message || {};
      add('assistant', m.type === 'text' ? m.content : grokbotCard(m));
      if (typeof e.respondedValue === 'string') add('user', e.respondedValue);
    } else if (e.kind === 'user-attachment') add('user', `[file: ${e.file_name || 'attachment'}]`);
    else if (e.kind === 'notice') add('assistant', `[${e.text}]`);
    else if (e.kind === 'event' && e.event?.type) add('assistant', `[${e.event.type}${e.event.action ? ` ${e.event.action}` : ''}${e.event.automationName ? `: ${e.event.automationName}` : ''}]`);
  }
  return fromIndex(all, from);
}

const READERS = { opencode: readOpenCode, antigravity: readAntigravity, cursor: readCursor, grokbot: readGrokbot };

// Messages from position `from` on. JSON-lines transcripts (Claude, Codex) count positions in bytes and stop at the
// last complete line; the others count messages. Returns the new position so the caller can resume.
export function readSince(file, kind, from = 0, maxBytes = 8 << 20) {
  if (READERS[kind]) return READERS[kind](file, from);
  let fd;
  try { fd = fs.openSync(file, 'r'); } catch { return { messages: [], end: from, missing: true }; }
  try {
    const size = fs.fstatSync(fd).size;
    if (from > size) from = 0; // the file was replaced
    const start = Math.max(from, size - maxBytes);
    const buf = Buffer.alloc(size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    const lastNl = buf.lastIndexOf(0x0a);
    if (lastNl < 0) return { messages: [], end: from };
    const text = buf.subarray(0, lastNl).toString('utf8');
    const lines = text.split('\n');
    if (start > from && start > 0) lines.shift(); // a cut first line
    const parse = PARSERS[kind] || claudeMessage;
    const messages = [];
    for (const line of lines) {
      if (!line.trim()) continue;
      try { const m = parse(JSON.parse(line)); if (m) messages.push(m); } catch {}
    }
    return { messages, end: start + lastNl + 1 };
  } finally { fs.closeSync(fd); }
}

// ---------------------------------------------------------------- shaping

// Lines that look like credentials never leave the machine, whether in a digest, a delta or an answer.
const SECRET_PATTERNS = [
  /\bm[at]_[A-Za-z0-9_-]{20,}/g, // Mesh's own machine tokens and agent keys
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b(sk|rk|pk)-(live|test|proj|ant)?[-_]?[A-Za-z0-9_-]{16,}/g,
  /\b(ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{20,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  /\b(bearer)\s+[A-Za-z0-9._~+/-]{16,}=*/gi,
  /\b([A-Z0-9_]*(SECRET|TOKEN|PASSWORD|PASSWD|API_KEY|APIKEY|PRIVATE_KEY)[A-Z0-9_]*)\s*[=:]\s*["']?[^\s"']{6,}/gi,
];
export function redact(text) {
  let t = String(text ?? '');
  for (const re of SECRET_PATTERNS) t = t.replace(re, (m, k) => (/[=:]/.test(m) && k && !/^(sk|rk|pk|bearer|gh)/i.test(k) ? `${k}=[redacted]` : '[redacted]'));
  return t;
}

// Newest-first packing into a character budget, rendered oldest-first.
export function format(messages, budget = 8000, perMessage = 1800) {
  const out = [];
  let used = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    const line = `${m.role === 'user' ? 'USER' : 'AGENT'}: ${clip(redact(m.text), perMessage)}`;
    if (used + line.length > budget && out.length) break;
    out.push(line);
    used += line.length;
  }
  return out.reverse().join('\n\n');
}

export function search(messages, query, budget = 8000) {
  const words = String(query || '').toLowerCase().split(/\W+/).filter((w) => w.length > 2);
  if (!words.length) return format(messages, budget);
  const scored = messages.map((m, i) => ({ m, i, s: words.reduce((n, w) => n + (m.text.toLowerCase().includes(w) ? 1 : 0), 0) }))
    .filter((x) => x.s > 0).sort((a, b) => b.s - a.s || b.i - a.i).slice(0, 12).sort((a, b) => a.i - b.i);
  return scored.length ? format(scored.map((x) => x.m), budget) : `(nothing in the parent session mentions "${clip(String(query), 80)}")`;
}
