// `mesh local`: the agent sessions on this machine, found on disk and only read, searched by what they say.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mesh-local-'));
process.env.MESH_CLAUDE_HOME = path.join(root, 'claude');
process.env.MESH_CODEX_HOME = path.join(root, 'codex');
process.env.MESH_OPENCODE_DB = path.join(root, 'none.db');
process.env.MESH_AGY_HOME = path.join(root, 'agy');
process.env.MESH_CURSOR_HOME = path.join(root, 'cursor');
process.env.MESH_GROKBOT_HOME = path.join(root, 'grokbot');
process.env.MESH_HOME = path.join(root, 'mesh');
const { listSessions, findSession, readLocal } = await import('../local.mjs');

const line = (o) => `${JSON.stringify(o)}\n`;
const claude = (id, cwd, msgs, extra = '') => {
  const dir = path.join(root, 'claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, `${id}.jsonl`);
  fs.writeFileSync(f, extra + msgs.map(([role, text]) => line({ type: role, cwd, message: { role, content: role === 'user' ? text : [{ type: 'text', text }] } })).join(''));
  return f;
};
const A = '11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa', B = '22222222-bbbb-4bbb-8bbb-bbbbbbbbbbbb', OLD = '33333333-cccc-4ccc-8ccc-cccccccccccc', KID = '44444444-dddd-4ddd-8ddd-dddddddddddd';
claude(A, '/work/billing', [['user', 'add refunds to the webhook'], ['assistant', 'Refunds go through Stripe events.'], ['user', 'now write the tests']], line({ type: 'ai-title', aiTitle: 'Stripe refunds' }));
claude(B, '/work/site', [['user', 'make the landing page faster'], ['assistant', 'Inlined the fonts.']]);
const old = claude(OLD, '/work/old', [['user', 'ancient work']]);
fs.utimesSync(old, new Date(Date.now() - 20 * 864e5), new Date(Date.now() - 20 * 864e5));
claude(KID, '/work/billing', [['user', 'You are a background copy of billing']], line({ type: 'system', entrypoint: 'sdk-cli' }));
const day = path.join(root, 'codex', 'sessions', '2026', '12', '15');
fs.mkdirSync(day, { recursive: true });
const CX = '55555555-eeee-4eee-8eee-eeeeeeeeeeee';
fs.writeFileSync(path.join(day, `rollout-2026-12-15T10-00-00-${CX}.jsonl`),
  line({ type: 'session_meta', payload: { id: CX, cwd: '/work/api' } })
  + line({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'rate limit the api gateway' }] } }));

test('lists recent sessions of every kind with title, folder and last ask; leaves out old ones and Mesh children', async () => {
  const l = await listSessions({ days: 7 });
  const ids = l.map((s) => s.id);
  assert.deepEqual(new Set(ids), new Set([A, B, CX]));
  const a = l.find((s) => s.id === A);
  assert.equal(a.title, 'Stripe refunds');
  assert.equal(a.project, 'billing');
  assert.equal(a.last, 'now write the tests');
  assert.equal(l.find((s) => s.id === B).title, 'make the landing page faster');
  assert.equal(l.find((s) => s.id === CX).project, 'api');
  assert.ok((await listSessions({ days: 30 })).some((s) => s.id === OLD));
});

test('search matches every word, in titles, folders and the conversation itself', async () => {
  assert.deepEqual((await listSessions({ query: 'stripe' })).map((s) => s.id), [A]);
  assert.deepEqual((await listSessions({ query: 'fonts site' })).map((s) => s.id), [B]);
  assert.deepEqual((await listSessions({ query: 'gateway' })).map((s) => s.id), [CX]);
  assert.equal((await listSessions({ query: 'stripe fonts' })).length, 0);
});

test('one session by the start of its id; read its work', async () => {
  const s = await findSession('1111');
  assert.equal(s.id, A);
  assert.match(readLocal(s), /Refunds go through Stripe events/);
  await assert.rejects(findSession('11'), /at least its first 4/);
  await assert.rejects(findSession('9999'), /no session on this machine/);
});
