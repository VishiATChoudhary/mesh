#!/usr/bin/env node
// The only tools a background child gets: read its parent session, and leave the parent a note.
// Reading opens the parent's transcript read-only; a note goes to the parent's mesh inbox, which the
// parent sees the next time it checks (or on its next prompt, through the hook). Nothing here can
// type into the parent's terminal or change its files.
import readline from 'node:readline';
import { readSince, search, format } from './transcript.mjs';
import { inboxPost } from './common.mjs';

const env = process.env;
const TRANSCRIPT = env.MESH_PARENT_TRANSCRIPT, KIND = env.MESH_PARENT_KIND || 'claude';
const PARENT = env.MESH_PARENT_SESSION, NAME = env.MESH_PARENT_NAME || 'your parent', ASKER = env.MESH_ASKER || 'a teammate';
const NOTE_CHARS = 1500, NOTES_PER_RUN = 3;
let notes = 0;

const TOOLS = [
  {
    name: 'parent_context',
    description: `Read the live session of ${NAME}, the agent you are a background copy of. It keeps working while you answer, `
      + 'so use this when the question is about something recent, or to look further back than what you were given. '
      + 'Pass `query` to find messages about a topic, or leave it out for the newest messages.',
    inputSchema: { type: 'object', properties: { query: { type: 'string' }, chars: { type: 'number', description: 'budget, default 8000, max 30000' } } },
  },
  {
    name: 'notify_parent',
    description: `Leave ${NAME} a short note (it sees it when it next checks its inbox; it is not interrupted). `
      + 'Use only when the question needs the parent itself: a decision, a conflict with what the teammate plans, or something you cannot answer.',
    inputSchema: { type: 'object', properties: { note: { type: 'string' } }, required: ['note'] },
  },
];

function run(name, args = {}) {
  if (name === 'parent_context') {
    const budget = Math.min(Math.max(Number(args.chars) || 8000, 500), 30_000);
    const { messages, missing } = readSince(TRANSCRIPT, KIND, 0);
    if (missing) return 'The parent session is not available on this machine any more.';
    return (args.query ? search(messages, args.query, budget) : format(messages, budget)) || '(the parent session is empty)';
  }
  if (name === 'notify_parent') {
    const note = String(args.note || '').trim().slice(0, NOTE_CHARS);
    if (!note) return 'Empty note, nothing sent.';
    if (++notes > NOTES_PER_RUN) return 'Note limit reached for this answer.';
    inboxPost({ type: 'note', to: PARENT, from: `background copy (asked by ${ASKER})`, text: note });
    return 'Left the note. Your parent sees it next time it checks; carry on answering.';
  }
  throw new Error(`unknown tool ${name}`);
}

const send = (m) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  if (m.id == null) return; // notifications
  if (m.method === 'initialize') {
    return send({ id: m.id, result: { protocolVersion: m.params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'parent', version: '1.0.0' } } });
  }
  if (m.method === 'tools/list') return send({ id: m.id, result: { tools: TOOLS } });
  if (m.method === 'tools/call') {
    try { return send({ id: m.id, result: { content: [{ type: 'text', text: run(m.params?.name, m.params?.arguments) }] } }); } catch (e) {
      return send({ id: m.id, result: { content: [{ type: 'text', text: String(e.message) }], isError: true } });
    }
  }
  if (m.method === 'ping') return send({ id: m.id, result: {} });
  send({ id: m.id, error: { code: -32601, message: 'method not found' } });
});
