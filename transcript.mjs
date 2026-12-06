// Read a coding agent's session transcript without touching it. Everything here is read-only:
// the parent session's files are never opened for writing.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HOME = os.homedir();
export const CLAUDE_HOME = process.env.MESH_CLAUDE_HOME || path.join(HOME, '.claude');
export const CODEX_HOME = process.env.MESH_CODEX_HOME || path.join(HOME, '.codex');

const clip = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);

// ---------------------------------------------------------------- locating

// The session the current shell belongs to: Claude Code and Codex both export their id to tool shells.
export function currentSession(env = process.env) {
  if (env.CLAUDE_CODE_SESSION_ID) return { kind: 'claude', sessionId: env.CLAUDE_CODE_SESSION_ID };
  const codex = env.CODEX_THREAD_ID || env.CODEX_SESSION_ID;
  if (codex) return { kind: 'codex', sessionId: codex };
  return null;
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

const NOISE = /^(<command-name>|<local-command-stdout>|<system-reminder>|Caveat:|\[Request interrupted|<environment_context>|<user_instructions>|# AGENTS\.md|<permissions instructions>)/;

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

const PARSERS = { claude: claudeMessage, codex: codexMessage };

// Messages from byte `from` to the last complete line. Returns the new offset so the caller can resume.
export function readSince(file, kind, from = 0, maxBytes = 8 << 20) {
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
