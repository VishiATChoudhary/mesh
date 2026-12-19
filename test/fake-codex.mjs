#!/usr/bin/env node
// Stands in for `codex exec`: records how it was called and writes its answer where -o says.
import fs from 'node:fs';

const args = process.argv.slice(2);
let input = '';
for await (const d of process.stdin) input += d;
fs.appendFileSync(process.env.MESH_FAKE_LOG, `${JSON.stringify({ bin: 'codex', args, input })}\n`);
const q = /<question nonce="\w+">\n([\s\S]*?)\n<\/question/.exec(input)?.[1] || '?';
const saw = /Postgres because ([^\n]*)/.exec(input)?.[1] || 'nothing';
fs.writeFileSync(args[args.indexOf('-o') + 1], `CODEX ANSWER to "${q}" | from the replay: ${saw}`);
