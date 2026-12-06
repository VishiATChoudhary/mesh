#!/usr/bin/env node
// Stands in for `claude -p`: records how it was called and answers with what it was given.
import fs from 'node:fs';
import crypto from 'node:crypto';

const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
let input = '';
for await (const d of process.stdin) input += d;
const session = opt('--session-id') || opt('--resume') || crypto.randomUUID();
const env = Object.keys(process.env).filter((k) => /^(CLAUDE|CODEX|SYNAPSE|MESH|AI_AGENT)/.test(k));
fs.appendFileSync(process.env.MESH_FAKE_LOG, `${JSON.stringify({ args, input, env })}\n`);
const q = /<question nonce="\w+">\n([\s\S]*?)\n<\/question/.exec(input)?.[1] || '?';
const update = /<parent-update nonce="\w+">\n([\s\S]*?)\n<\/parent-update/.exec(input)?.[1];
const result = `ANSWER to "${q}"${update ? ` | saw update: ${update.replace(/\s+/g, ' ').slice(0, 200)}` : ''} | key sk-ant-abcdefghijklmnopqrstuvwx`;
process.stdout.write(JSON.stringify({ type: 'result', is_error: false, result, session_id: session }));
