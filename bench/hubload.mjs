// What one busy machine costs a hub in an hour: rows written, database round trips and requests. Runs on a made-up
// clock against an in-memory database, so it takes seconds.
//   node bench/hubload.mjs [hub folder] [old|new worker]
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = path.resolve(process.argv[2] || '.'), worker = process.argv[3] || 'new';
const load = (f) => import(pathToFileURL(path.join(dir, f)));
const { createHub } = await load('hub.mjs');
const { upsertUser, newToken } = await load('accounts.mjs');
const SESSIONS = 100, SHARED = 5, ACTIVE = 3, HOUR = 3600;

let clock = Date.now();
Date.now = () => clock;
const fake = { id: 'x', secret: 'y', authorize: 'http://x/a', token: 'http://x/t', api: 'http://x/api', userinfo: 'http://x/u' };
const hub = createHub({ db: ':memory:', secret: 'bench', providers: { github: fake }, holdPolls: false });
await new Promise((r) => hub.server.listen(0, '127.0.0.1', r));
await hub.ready();
const db = hub.db, n = { requests: 0, roundTrips: 0, rowsWritten: 0 };
const user = await upsertUser(db, { provider: 'github', pid: 1, email: 'a@b.test', verified: true, name: 'a', login: 'a' });
const token = await newToken(db, user.id, 'laptop');
for (const k of ['all', 'get', 'run', 'batch']) {
  const was = db[k]; if (!was) continue;
  db[k] = async (...a) => { const r = await was(...a); n.roundTrips++; for (const x of [r].flat()) if (k === 'run' || k === 'batch') n.rowsWritten += x.changes; return r; };
}
const post = async (route, body) => {
  n.requests++;
  const r = await fetch(`http://127.0.0.1:${hub.server.address().port}/v1/${route}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  const j = await r.json(); if (!r.ok) throw new Error(`${route}: ${j.error}`); return j;
};
const start = clock, at = (i) => (i < ACTIVE ? clock : start - i * 60_000);
const sessions = () => Array.from({ length: SESSIONS }, (_, i) => ({ id: `s${i}`, kind: 'claude', project: 'p', at: at(i) }));
const agents = () => Array.from({ length: SHARED }, (_, i) => ({ local: `s${i}`, name: `a${i}`, kind: 'claude', project: 'p', summary: 'w', ...(i < ACTIVE ? { digest: `d${clock}` } : {}) }));
const publish = () => post('publish', { agents: agents(), gone: [] }), local = () => post('local/publish', { sessions: sessions(), titles: false });

let since = -1;
await publish(); await local();
for (const k of Object.keys(n)) n[k] = 0;
for (let s = 5; s <= HOUR; s += 5) {
  clock += 5000;
  if (worker === 'old') {
    if (s % 15 === 0) { await publish(); await local(); await post('requests', {}); }
    if (s % 25 === 0) { await post('poll', { wait: 0 }); await post('requests', {}); }
  } else {
    if (s % 60 === 0) { await publish(); await local(); }
    if (s % 600 === 0) await post('requests', {});
    if (s % 30 === 0) since = (await post('poll', { since })).v ?? since;
  }
}
console.log(`${worker} worker, one hour:`, JSON.stringify(n), `| rows written in 30 days: ${(n.rowsWritten * 720 / 1e6).toFixed(2)}M`);
hub.server.closeAllConnections(); hub.server.close();
