// What the hub asks of its database, over the libSQL HTTP path a serverless hub uses (a small stand-in for Turso):
// a cold start that finds its tables current writes nothing, a database that refuses writes still serves reads, and
// what did not change is not written again.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { createHub } from '../hub.mjs';
import { upsertUser, newToken } from '../accounts.mjs';

const fake = { id: 'x', secret: 'y', authorize: 'http://x/a', token: 'http://x/t', api: 'http://x/api', userinfo: 'http://x/u' };
const sql = new DatabaseSync(':memory:');
let blocked = false, trips = 0, statements = 0, written = 0;
const enc = (v) => (v === null ? { type: 'null' } : typeof v === 'number' ? { type: 'integer', value: String(v) } : { type: 'text', value: String(v) });
const turso = http.createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c;
  trips++;
  const results = JSON.parse(body).requests.map((r) => {
    if (r.type === 'close') return { type: 'ok', response: { type: 'close' } };
    statements++;
    try {
      if (blocked && !/^\s*SELECT/i.test(r.stmt.sql)) throw new Error('Operation was blocked: SQL write operations are forbidden');
      const st = sql.prepare(r.stmt.sql), args = (r.stmt.args || []).map((a) => (a.type === 'null' ? null : a.type === 'integer' ? Number(a.value) : a.value));
      const cols = st.columns().map((c) => c.name);
      if (cols.length) return { type: 'ok', response: { type: 'execute', result: { cols: cols.map((name) => ({ name })), rows: st.all(...args).map((row) => cols.map((c) => enc(row[c]))), affected_row_count: 0 } } };
      const changes = Number(st.run(...args).changes); written += changes;
      return { type: 'ok', response: { type: 'execute', result: { cols: [], rows: [], affected_row_count: changes } } };
    } catch (e) { return { type: 'error', error: { message: e.message } }; }
  });
  res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ results }));
});
const hubs = [];
async function start() {
  const hub = createHub({ libsql: { url: `http://127.0.0.1:${turso.address().port}`, token: 't' }, secret: '', providers: { github: fake } });
  hubs.push(hub);
  await new Promise((r) => hub.server.listen(0, '127.0.0.1', r));
  await hub.ready();
  const url = `http://127.0.0.1:${hub.server.address().port}`;
  return { hub, url, post: async (route, body, token) => {
    const r = await fetch(`${url}/v1/${route}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body || {}) });
    return { ...(await r.json()), status: r.status };
  } };
}
const ok = (r) => { assert.equal(r.status, 200, JSON.stringify(r)); return r; };
const wrote = async (fn) => { const was = written; await fn(); return written - was; };
let h, user, token;

before(async () => {
  await new Promise((r) => turso.listen(0, '127.0.0.1', r));
  h = await start();
  user = await upsertUser(h.hub.db, { provider: 'github', pid: 1, email: 'a@b.test', verified: true, name: 'a', login: 'loada' });
  token = await newToken(h.hub.db, user.id, 'laptop');
});
after(async () => {
  for (const x of hubs) { x.server.closeAllConnections(); await new Promise((r) => x.server.close(r)); }
  turso.closeAllConnections(); await new Promise((r) => turso.close(r));
});

test('a cold start with current tables is one read; with writes refused, sign-in pages and reads still work', async () => {
  ok(await h.post('agents', {}, token));
  trips = statements = 0;
  await start();
  assert.deepEqual([trips, statements], [1, 1]);

  sql.prepare('UPDATE tokens SET used = 1').run(); // stale, so the hub tries to note it and is refused
  blocked = true;
  try {
    const cold = await start();
    assert.equal((await fetch(`${cold.url}/login`)).status, 200);
    ok(await cold.post('agents', {}, token));
  } finally { blocked = false; }
});

test('a setup that was cut short is not recorded as done', async () => {
  sql.prepare("UPDATE meta SET v = 'older' WHERE k = 'schema'").run();
  blocked = true;
  try { await assert.rejects(start(), /forbidden/); } finally { blocked = false; }
  assert.equal(sql.prepare("SELECT v FROM meta WHERE k = 'schema'").get().v, 'older');
  await start();
  assert.notEqual(sql.prepare("SELECT v FROM meta WHERE k = 'schema'").get().v, 'older');
});

test('unchanged agents and sessions are not written again; a changed one is one row', async () => {
  const agents = ['a', 'b', 'c'].map((x) => ({ local: x, name: x, kind: 'claude', project: 'p', digest: 'one' }));
  ok(await h.post('publish', { agents }, token));
  assert.equal(await wrote(async () => ok(await h.post('publish', { agents }, token))), 0);
  agents[1].digest = 'two';
  assert.equal(await wrote(async () => ok(await h.post('publish', { agents }, token))), 1);
  assert.equal(ok(await h.post('read', { agent: 'b' }, token)).digest, 'two');
  assert.equal(ok(await h.post('agents', {}, token)).agents.length, 3);

  const sessions = Array.from({ length: 50 }, (_, i) => ({ id: `s${i}`, kind: 'claude', project: 'p', at: 1000 + i }));
  ok(await h.post('local/publish', { sessions }, token));
  assert.equal(await wrote(async () => ok(await h.post('local/publish', { sessions }, token))), 0);
  sessions[3].at = 5000;
  assert.equal(ok(await h.post('local/publish', { sessions }, token)).later, true, 'too soon: the worker sends it again');
  sql.prepare('UPDATE udevices SET wrote = 0').run();
  const next = sessions.slice(0, 49);
  assert.equal(await wrote(async () => ok(await h.post('local/publish', { sessions: next }, token))), 3, 'one changed, one gone, one for the machine');
  const seen = ok(await h.post('local/list', {}, token)).sessions;
  assert.equal(seen.length, 49);
  assert.equal(seen.find((s) => s.id === 's3').at, 5000);
});

test('turning the list off goes through at once', async () => {
  ok(await h.post('local/publish', { sessions: [] }, token));
  assert.equal(ok(await h.post('local/list', {}, token)).sessions.length, 0);
});

test('a question nobody answered in time raises the asker\'s number', async () => {
  const old = Date.now() - 25 * 3600_000;
  await h.hub.db.run("INSERT INTO asks (id, conv, from_member, to_member, to_agent, question, status, created, updated) VALUES ('late', 'c', ?, 'gone', 'x', 'q', 'queued', ?, ?)", [user.id, old, old]);
  const fresh = await start(); // each instance sweeps on its own clock
  const r = ok(await fresh.post('poll', { since: 0 }, token));
  assert.equal(r.answers[0]?.error, 'expired');
});
