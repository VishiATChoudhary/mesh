// Agents beyond the coding CLIs: Grok Bot (its bots' conversations, read from the app's own store), journals
// (what an agent Mesh cannot read writes down itself), and the MCP server for agents without a shell.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mesh-any-'));
for (const [k, d] of [['CLAUDE_HOME', 'claude'], ['CODEX_HOME', 'codex'], ['AGY_HOME', 'agy'], ['CURSOR_HOME', 'cursor'], ['GROKBOT_HOME', 'grokbot']]) process.env[`MESH_${k}`] = path.join(root, d);
process.env.MESH_OPENCODE_DB = path.join(root, 'none.db');
process.env.MESH_HOME = path.join(root, 'mesh');
const T = await import('../transcript.mjs');
const { listSessions, findSession, readLocal, activeSessions } = await import('../local.mjs');

const b32 = (s) => { let bits = '', out = ''; for (const b of Buffer.from(s)) bits += b.toString(2).padStart(8, '0'); for (let i = 0; i < bits.length; i += 5) out += 'abcdefghijklmnopqrstuvwxyz234567'[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)]; return out; };
const store = path.join(root, 'grokbot', 'sand-client-persistence');
fs.mkdirSync(store, { recursive: true });
const put = (key, value) => fs.writeFileSync(path.join(store, `${b32(`sand.client.slice.account.google-oauth2%7Cuser_1.${key}`)}.blob`), JSON.stringify({ schemaVersion: 1, value }));
const BOT = '0d5db319-6379-42bf-865d-bfa90f76ffff', QUIET = '1ae32447-4b3f-42fb-8612-27a30de18ad3';
put('roster.last-roster', { rows: [{ id: BOT, name: 'LaunchBot' }, { id: QUIET, name: 'Quiet' }] });
put('ui-layout', { anything: true });
put(`transcript.replicas.${BOT}`, { entries: [
  { kind: 'send-message', id: 'tbs0', message: { type: 'text', content: 'Hi, I am LaunchBot.' }, timestampMs: 1797336271565 },
  { kind: 'send-message', id: 'tbs1', message: { type: 'widget', widget: { prompt: 'What first?', options: [{ label: 'Launch posts' }, { label: 'Research' }] } }, respondedValue: 'Launch posts' },
  { kind: 'message', id: 't0u', role: 'user', content: 'draft the Hacker News post for themesh.sh' },
  { kind: 'send-message', id: 't0s1', message: { type: 'text', content: 'Drafted the Show HN post.' } },
  { kind: 'send-message', id: 't0s2', message: { type: 'attachment', file_name: 'mesh-launch.tar.gz' } },
  { kind: 'send-message', id: 't0s3', message: { type: 'secret-request', secretRequest: { label: 'X Chat PIN' } }, secretProvided: true },
  { kind: 'user-attachment', id: 't1ua0', file_name: 'logo.png' },
  { kind: 'event', id: 'e1', event: { type: 'automation-changed', action: 'created', automationName: 'Daily post' } },
  { kind: 'something-new', id: 'x' },
] });
put(`transcript.replicas.${QUIET}`, { entries: [] });

test('Grok Bot: every bot is a session, named after the bot, read from the app\'s own store', async () => {
  assert.deepEqual(T.grokbotBots().map((b) => [b.id, b.name]).sort(), [[BOT, 'LaunchBot'], [QUIET, 'Quiet']]);
  const file = T.locate('grokbot', BOT);
  assert.ok(file?.endsWith('.blob'));
  assert.equal(T.locate('grokbot', '99999999-0000-4000-8000-000000000000'), null);
  const r = T.readSince(file, 'grokbot', 0);
  assert.deepEqual(r.messages.map((m) => [m.role, m.text]), [
    ['assistant', 'Hi, I am LaunchBot.'], ['assistant', 'What first?\n- Launch posts\n- Research'], ['user', 'Launch posts'],
    ['user', 'draft the Hacker News post for themesh.sh'], ['assistant', 'Drafted the Show HN post.'], ['assistant', '[file: mesh-launch.tar.gz]'],
    ['assistant', '[asks the user for: X Chat PIN]'], ['user', '[file: logo.png]'], ['assistant', '[automation-changed created: Daily post]'],
  ]);
  assert.equal(T.readSince(file, 'grokbot', r.end).messages.length, 0, 'resumes after what it read');
  assert.equal(T.readSince(path.join(store, 'gone.blob'), 'grokbot', 0).missing, true);
  const s = (await listSessions({ query: 'hacker news' }))[0];
  assert.deepEqual([s.kind, s.id, s.project, s.title], ['grokbot', BOT, 'LaunchBot', 'LaunchBot']);
  assert.match(readLocal(await findSession(BOT.slice(0, 6))), /Drafted the Show HN post/);
  assert.ok((await activeSessions()).some((x) => x.kind === 'grokbot' && x.project === 'LaunchBot'), 'listed for the owner on the web');
});

test('journal: an agent Mesh cannot read writes its own, and that is its session', async () => {
  assert.equal(T.journalId('Muse Code!'), 'j-muse-code');
  T.journalAdd('muse', 'Picked warm neutrals for the Q1 moodboard.');
  T.journalAdd('muse', 'make three directions', 'user');
  assert.throws(() => T.journalAdd('muse', '  '), /nothing to log/);
  const file = T.locate('journal', 'j-muse');
  assert.deepEqual(T.readSince(file, 'journal', 0).messages.map((m) => [m.role, m.text]), [['assistant', 'Picked warm neutrals for the Q1 moodboard.'], ['user', 'make three directions']]);
  assert.equal(T.locate('journal', 'j-nobody'), null);
  const s = await findSession('j-muse');
  assert.deepEqual([s.kind, s.project], ['journal', 'muse']);
});

test('mesh mcp: the commands as tools, the caller named by --as', async () => {
  const p = spawn(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'cli.mjs'), 'mcp', '--as', 'Instinct'], { env: process.env });
  let out = '';
  p.stdout.on('data', (d) => { out += d; });
  const rpc = (id, method, params) => p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  rpc(1, 'initialize', {});
  rpc(2, 'tools/list');
  rpc(3, 'tools/call', { name: 'mesh_log', arguments: { text: 'Ranked the leads; top five are in the sheet.' } });
  rpc(4, 'tools/call', { name: 'mesh_local_read', arguments: { id: 'j-instinct' } });
  rpc(5, 'tools/call', { name: 'mesh_inbox', arguments: {} });
  rpc(6, 'tools/call', { name: 'mesh_ask', arguments: { agent: 'x' } });
  rpc(7, 'tools/call', { name: 'mesh_agents', arguments: {} });
  for (let i = 0; i < 100 && out.split('\n').filter(Boolean).length < 7; i++) await new Promise((r) => setTimeout(r, 100));
  p.kill();
  const by = Object.fromEntries(out.split('\n').filter(Boolean).map((l) => JSON.parse(l)).map((m) => [m.id, m.result]));
  const text = (id) => by[id].content[0].text;
  assert.match(by[1].instructions, /You are "instinct"/);
  assert.ok(['mesh_ask', 'mesh_read', 'mesh_inbox', 'mesh_log', 'mesh_share', 'mesh_local'].every((n) => by[2].tools.some((t) => t.name === n && !('argv' in t))));
  assert.equal(text(3), 'Logged.');
  assert.match(text(4), /Ranked the leads/);
  assert.equal(text(5), 'Nothing new.');
  assert.ok(by[6].isError && /question is required/.test(text(6)));
  assert.ok(by[7].isError, 'not connected to a hub: says so instead of failing silently');
});

test('hub /mcp: an agent key lists, reads, asks and keeps a journal; it opens nothing else', async () => {
  const { createHub } = await import('../hub.mjs');
  const { upsertUser, newToken } = await import('../accounts.mjs');
  const hub = createHub({ secret: 's'.repeat(32), providers: { github: { id: 'x', secret: 'y' } } });
  await new Promise((r) => hub.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${hub.server.address().port}`;
  await hub.ready();
  try {
    const ana = await upsertUser(hub.db, { provider: 'github', pid: 9101, email: 'ana@a.test', verified: true, name: 'ana', login: 'anamcp' });
    const laptop = await newToken(hub.db, ana.id, 'ana-laptop');
    const post = async (p, body, auth) => { const r = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', ...(auth ? { authorization: `Bearer ${auth}` } : {}) }, body: JSON.stringify(body) }); return { status: r.status, body: r.status === 202 ? null : await r.json() }; };
    const made = (await post('/v1/tokens/agent', { name: 'Muse' }, laptop)).body;
    assert.equal(made.name, 'muse');
    assert.match(made.key, /^ma_/);
    assert.equal(made.url, `${base}/mcp`);
    const rpc = async (method, params, key = made.key) => (await post('/mcp', { jsonrpc: '2.0', id: 1, method, params }, key)).body;
    const tool = async (name, args) => { const r = (await rpc('tools/call', { name, arguments: args })).result; return { text: r.content[0].text, bad: !!r.isError }; };

    assert.equal((await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status, 401, 'no key');
    assert.equal((await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' }, laptop)).status, 401, 'a machine token is not an agent key');
    assert.equal((await post('/v1/agents', {}, made.key)).status, 401, 'an agent key opens only /mcp');
    assert.equal((await post('/mcp', { jsonrpc: '2.0', method: 'notifications/initialized' }, made.key)).status, 202);
    assert.match((await rpc('initialize', {})).result.instructions, /You are "muse" on the Mesh, for @anamcp/);
    assert.ok((await rpc('tools/list')).result.tools.some((t) => t.name === 'mesh_ask'));
    assert.equal((await fetch(`${base}/mcp?key=${made.key}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' }) })).status, 200, 'key in the URL');

    // the laptop shares a session; the agent sees it, reads it, and its question reaches the laptop's worker
    await post('/v1/publish', { agents: [{ local: 's1', name: 'billing', kind: 'claude', project: 'api', summary: 'refunds', digest: 'USER: add refunds\n\nAGENT: Done through Stripe events.' }] }, laptop);
    assert.match((await tool('mesh_agents', {})).text, /billing@anamcp \(claude, api; yours\): refunds/);
    assert.match((await tool('mesh_read', { agent: 'billing' })).text, /Done through Stripe events/);
    const asking = tool('mesh_ask', { agent: 'billing', question: 'how do refunds work?' });
    let ask;
    for (let i = 0; i < 50 && !ask; i++) { ask = (await post('/v1/poll', { wait: 0 }, laptop)).body.asks?.[0]; if (!ask) await new Promise((r) => setTimeout(r, 50)); }
    assert.equal(ask.from, 'muse@anamcp');
    await post('/v1/answer', { id: ask.id, answer: 'Through Stripe events.' }, laptop);
    assert.match((await asking).text, /billing@anamcp answered \(conversation \w+\):\n\nThrough Stripe events\./);
    assert.match((await tool('mesh_result', { id: ask.id })).text, /Through Stripe events/);
    assert.ok((await tool('mesh_ask', { agent: 'billing' })).bad);

    // its journal is an agent of its owner's that others can read; secrets never reach it
    assert.match((await tool('mesh_log', { text: 'Picked warm neutrals. API_KEY=abcdef123456', summary: 'moodboards' })).text, /muse is now on the Mesh/);
    assert.equal((await tool('mesh_log', { text: 'Exported to Figma.' })).text, 'Logged.');
    const card = (await post('/v1/read', { agent: 'muse' }, laptop)).body;
    assert.equal(card.agent.kind ?? 'journal', 'journal');
    assert.match(card.digest, /Picked warm neutrals\. API_KEY=\[redacted\]\n\nAGENT: Exported to Figma\./);

    // nobody's machine holds that journal: a question for it goes to its owner's machine, with the journal to answer from
    const q = (await post('/v1/ask', { agent: 'muse', question: 'which palette?', from: 'billing' }, laptop)).body;
    const got = (await post('/v1/poll', { wait: 0 }, laptop)).body.asks.find((x) => x.id === q.id);
    assert.deepEqual([got.local, got.hosted.name], ['j-muse', 'muse']);
    const { hostedShare } = await import('../daemon.mjs');
    const share = hostedShare(got);
    assert.deepEqual([share.kind, share.name, share.hosted], ['journal', 'muse', true]);
    assert.deepEqual(T.readSince(share.transcript, 'journal', 0).messages.map((m) => m.text), ['Picked warm neutrals. API_KEY=[redacted]', 'Exported to Figma.']);
    assert.equal(hostedShare({ local: '../x', hosted: { digest: 'x' } }), null);
    assert.equal(hostedShare({ local: 'j-muse' }), null);
    await post('/v1/answer', { id: q.id, answer: 'Warm neutrals.' }, laptop);
    assert.equal((await post('/v1/result', { id: q.id }, laptop)).body.answer, 'Warm neutrals.');

    // revoked like a machine: the key stops working
    const listed = (await post('/v1/tokens', {}, laptop)).body.tokens.find((t) => t.label === 'agent:muse');
    await post('/v1/tokens/revoke', { id: listed.id }, laptop);
    assert.equal((await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'ping' }, made.key)).status, 401);
  } finally { hub.server.closeAllConnections(); await new Promise((r) => hub.server.close(r)); }
});

test('mesh setup lists what is on the machine; mesh connect makes an app\'s key and the sentence to paste', async () => {
  const { createHub } = await import('../hub.mjs');
  const { upsertUser, newToken } = await import('../accounts.mjs');
  const hub = createHub({ secret: 's'.repeat(32), providers: { github: { id: 'x', secret: 'y' } } });
  await new Promise((r) => hub.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${hub.server.address().port}`;
  await hub.ready();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mesh-setup-'));
  fs.mkdirSync(path.join(home, '.grok', 'skills'), { recursive: true });
  fs.mkdirSync(path.join(home, 'mesh'), { recursive: true });
  const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'cli.mjs');
  const mesh = (...args) => new Promise((resolve) => {
    const p = spawn(process.execPath, [CLI, ...args], { env: { ...process.env, HOME: home, PATH: path.dirname(process.execPath), MESH_HOME: path.join(home, 'mesh'), MESH_NO_CLIPBOARD: '1' } });
    let out = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; }); p.on('close', () => resolve(out));
  });
  try {
    const ana = await upsertUser(hub.db, { provider: 'github', pid: 9201, email: 'ana@s.test', verified: true, name: 'ana', login: 'anasetup' });
    fs.writeFileSync(path.join(home, 'mesh', 'config.json'), JSON.stringify({ hub: base, token: await newToken(hub.db, ana.id, 'laptop'), user: { handle: 'anasetup' } }));
    let s = await mesh('setup');
    assert.match(s, /Signed in as @anasetup/);
    assert.match(s, /✓ Grok Build/);
    assert.match(s, /Grok Bot: 2 bots on this machine/);
    assert.match(s, /• Grok Bot: run `mesh connect grokbot`/);
    assert.ok(fs.existsSync(path.join(home, '.grok', 'skills', 'mesh', 'SKILL.md')), 'the skill reaches an agent with its own skills folder');
    assert.ok(!fs.existsSync(path.join(home, '.hermes')), 'and makes no folder for one that is not installed');

    const c = await mesh('connect', 'grokbot');
    const key = /Bearer (ma_[\w-]+)"/.exec(c)?.[1];
    assert.ok(key && c.includes(`${base}/mcp`), 'without a clipboard the sentence is printed');
    assert.equal(T.redact(c).includes(key), false, 'a key never survives into a shared digest');
    assert.match(await mesh('setup'), /• Grok Bot: .*\(a key was made before but never used\)/);
    // the app uses the key: it is connected, and connect does not replace a working key by accident
    await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) });
    s = await mesh('setup');
    assert.match(s, /Connected apps:\n {2}✓ Grok Bot/);
    assert.doesNotMatch(s, /mesh connect grokbot/);
    assert.match(await mesh('connect', 'grokbot'), /already connected/);
    const again = /Bearer (ma_[\w-]+)"/.exec(await mesh('connect', 'grokbot', '--new'))[1];
    assert.notEqual(again, key);
    assert.equal((await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: '{"jsonrpc":"2.0","id":1,"method":"ping"}' })).status, 401, 'the replaced key is dead');
    // any other app by name
    assert.match(await mesh('connect', 'Instinct'), /Paste this into Instinct's chat/);
    assert.match(await mesh('setup'), /• instinct: run `mesh connect instinct`/);
  } finally { hub.server.closeAllConnections(); await new Promise((r) => hub.server.close(r)); }
});
