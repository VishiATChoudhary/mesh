#!/usr/bin/env node
// Synapse Mesh hub: the shared service teams connect their agents to.
//
// The hub never runs an agent. It keeps who is on a team, which agents they share (a name, a short
// summary and a redacted digest of recent work), and routes questions between them. Answers are made
// on the owner's machine by a background child of the asked agent, so the hub only ever carries text.
//
//   POST /v1/teams   {team, name}           -> {token, team, member, invite}   start a team
//   POST /v1/invite                         -> {invite}                        a code teammates join with
//   POST /v1/join    {invite, name}         -> {token, team, member}
//   POST /v1/publish {agents, gone}         -> {ok}                            heartbeat + digests of my agents
//   POST /v1/agents                         -> {agents}                        everything shared on my team
//   POST /v1/read    {agent}                -> {agent, digest}
//   POST /v1/ask     {agent, question, from, conv} -> {id, conv}
//   POST /v1/result  {id, wait}             -> {status, answer?, error?}       long-polls up to 25 s
//   POST /v1/poll    {wait}                 -> {asks, answers}                 long-polls up to 25 s
//   POST /v1/answer  {id, answer | error}   -> {ok}
//   POST /v1/leave                          -> {ok}
//   GET  /health
//   GET  /  /join                           -> the Mesh page (landing + setup; /join#mesh:... is an invite)
//   GET  /install.sh                        -> the installer, pointed at this hub
//   GET  /dl/<file>                         -> the client files the installer fetches
//
// Every /v1 call but teams and join carries "authorization: Bearer <member token>".
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// what the installer downloads: the client, the skill, nothing of the hub's data
export const CLIENT_FILES = ['cli.mjs', 'common.mjs', 'daemon.mjs', 'child.mjs', 'parent-mcp.mjs', 'transcript.mjs', 'ui.mjs', 'hub.mjs', 'package.json', 'skill/SKILL.md'];
const TYPES = { '.mjs': 'text/javascript', '.json': 'application/json', '.md': 'text/markdown', '.sh': 'text/x-shellscript', '.html': 'text/html', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg' };
const FONTS = ['geist.woff2', 'fragment-mono.woff2'];
const LOGOS = ['claude.svg', 'codex.svg', 'cursor.svg', 'gemini.svg', 'opencode.svg', 'antigravity.svg', 'copilot.svg'];
const SIGNIN_CLOUD = (process.env.HUB_CLOUD_URL || 'https://app.heysynapse.dev').replace(/\/+$/, '');

// GET pages and files. The hub's own address goes into the page and installer, so a self-hosted hub hands out itself.
function serveStatic(req, res, p) {
  const proto = String(req.headers['x-forwarded-proto'] || (req.socket?.encrypted ? 'https' : 'http')).split(',')[0];
  const origin = `${proto}://${req.headers['x-forwarded-host'] || req.headers.host}`;
  let file = null, fill = false;
  if (p === '/signin') { res.writeHead(302, { location: `${SIGNIN_CLOUD}/` }); res.end(); return true; } // Synapse's own sign-in
  if (p === '/' || p === '/join' || p === '/index.html') { file = 'site/index.html'; fill = true; }
  else if (p === '/install.sh') { file = 'site/install.sh'; fill = true; }
  else if (p.startsWith('/dl/') && CLIENT_FILES.includes(p.slice(4))) file = p.slice(4);
  else if (p.startsWith('/fonts/') && FONTS.includes(p.slice(7))) file = `site/fonts/${p.slice(7)}`;
  else if (p.startsWith('/logos/') && LOGOS.includes(p.slice(7))) file = `site/logos/${p.slice(7)}`;
  else if (p === '/img/you.jpg') file = 'site/img/you.jpg';
  if (!file) return false;
  let body;
  try { body = fs.readFileSync(path.join(HERE, file)); } catch { return false; }
  if (fill) body = body.toString('utf8').replaceAll('__HUB__', origin);
  const font = /\.(woff2|svg|jpg)$/.test(file);
  res.writeHead(200, { 'content-type': font ? TYPES[path.extname(file)] : `${TYPES[path.extname(file)] || 'text/plain'}; charset=utf-8`, 'cache-control': file.endsWith('.woff2') ? 'public, max-age=31536000, immutable' : /\.(svg|jpg)$/.test(file) ? 'public, max-age=86400' : 'public, max-age=60' });
  res.end(req.method === 'HEAD' ? undefined : body);
  return true;
}

export const LIMITS = {
  body: 1 << 20, question: 4000, answer: 8000, digest: 60_000, summary: 300, agents: 50,
  asksPerHour: 240, waitMs: 25_000, onlineMs: 90_000, askTtl: 24 * 3600_000, inviteTtl: 7 * 24 * 3600_000,
};

const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u0008\u000b-\u001f]/g, ' ').trim().slice(0, n);
const slug = (s) => clean(s, 40).toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
const id = () => crypto.randomBytes(8).toString('hex');

// ---- storage: SQLite on this machine (node:sqlite), or Turso / libSQL over HTTP for a serverless host (Vercel),
// where no disk lasts. Both take the same SQL; the HTTP one needs no package, only fetch.
async function sqliteStore(file) {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(file), cache = new Map();
  const st = (sql) => { let p = cache.get(sql); if (!p) { p = db.prepare(sql); cache.set(sql, p); } return p; };
  return {
    script: async (sql) => { db.exec(sql); },
    all: async (sql, args = []) => st(sql).all(...args),
    get: async (sql, args = []) => st(sql).get(...args),
    run: async (sql, args = []) => ({ changes: Number(st(sql).run(...args).changes) }),
    close: () => db.close(),
  };
}
function libsqlStore(url, token) {
  const base = String(url).replace(/^libsql:\/\//, 'https://').replace(/\/+$/, '');
  const enc = (v) => v === null || v === undefined ? { type: 'null' }
    : typeof v === 'number' ? (Number.isInteger(v) ? { type: 'integer', value: String(v) } : { type: 'float', value: v })
    : { type: 'text', value: String(v) };
  const dec = (c) => c.type === 'null' ? null : c.type === 'integer' ? Number(c.value) : c.type === 'float' ? Number(c.value) : c.type === 'blob' ? Buffer.from(c.base64, 'base64') : c.value;
  async function pipeline(stmts) {
    const r = await fetch(`${base}/v2/pipeline`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ requests: [...stmts.map(([sql, args = []]) => ({ type: 'execute', stmt: { sql, args: args.map(enc) } })), { type: 'close' }] }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!r.ok) throw new Error(`database answered ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const out = await r.json();
    return out.results.slice(0, stmts.length).map((x) => {
      if (x.type === 'error') throw new Error(`database: ${x.error?.message || 'error'}`);
      const res = x.response.result, cols = res.cols.map((c) => c.name);
      return { rows: res.rows.map((row) => Object.fromEntries(row.map((c, i) => [cols[i], dec(c)]))), changes: res.affected_row_count };
    });
  }
  return {
    script: async (sql) => { await pipeline(sql.split(';').map((x) => x.replace(/--[^\n]*/g, '').trim()).filter((x) => x && !/^PRAGMA/i.test(x)).map((x) => [x])); },
    all: async (sql, args) => (await pipeline([[sql, args]]))[0].rows,
    get: async (sql, args) => (await pipeline([[sql, args]]))[0].rows[0],
    run: async (sql, args) => ({ changes: (await pipeline([[sql, args]]))[0].changes }),
    close: () => {},
  };
}

// Two ways in. Team mode: the hub's own teams and invite codes (tokens it signs itself). Cloud mode: Synapse
// accounts; the token is signed by Synapse Cloud (Ed25519) and lists exactly which agents its holder may reach.
export function createHub({ db: file = ':memory:', secret = process.env.HUB_SECRET, cloudKey = null, libsql = null } = {}) {
  const cloudPub = cloudKey ? crypto.createPublicKey(cloudKey) : null;
  let db = null;
  const SCHEMA = `
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
    CREATE TABLE IF NOT EXISTS teams (id TEXT PRIMARY KEY, name TEXT, created INTEGER);
    CREATE TABLE IF NOT EXISTS not_before (user TEXT PRIMARY KEY, at INTEGER); -- tokens issued before this are void (a revocation)
    CREATE TABLE IF NOT EXISTS members (id TEXT PRIMARY KEY, team TEXT, name TEXT, created INTEGER, gone INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS agents (
      id TEXT PRIMARY KEY, team TEXT, member TEXT, local TEXT, name TEXT, kind TEXT, project TEXT,
      summary TEXT, digest TEXT, updated INTEGER);
    CREATE TABLE IF NOT EXISTS asks (
      id TEXT PRIMARY KEY, team TEXT, conv TEXT, from_member TEXT, from_agent TEXT, to_agent TEXT, to_member TEXT,
      question TEXT, status TEXT, answer TEXT, error TEXT, created INTEGER, updated INTEGER, collected INTEGER DEFAULT 0);
    CREATE INDEX IF NOT EXISTS asks_to ON asks (to_member, status);
    CREATE INDEX IF NOT EXISTS asks_from ON asks (from_member, status, collected);
  `;
  // opened on the first request: a serverless function starts cold for each new instance
  const ready = (async () => {
    db = libsql?.url ? libsqlStore(libsql.url, libsql.token) : await sqliteStore(file);
    await db.script(SCHEMA);
    // a hub without HUB_SECRET keeps the one it made, so tokens survive a restart
    if (!secret) {
      secret = (await db.get("SELECT v FROM meta WHERE k = 'secret'"))?.v;
      if (!secret) {
        const mine = crypto.randomBytes(32).toString('hex');
        await db.run("INSERT INTO meta VALUES ('secret', ?) ON CONFLICT(k) DO NOTHING", [mine]);
        secret = (await db.get("SELECT v FROM meta WHERE k = 'secret'")).v; // two cold starts at once agree on one
      }
    }
  })();

  const b64 = (s) => Buffer.from(s).toString('base64url');
  const mac = (s) => crypto.createHmac('sha256', secret).update(s).digest('base64url');
  const sign = (obj) => { const body = b64(JSON.stringify(obj)); return `${body}.${mac(body)}`; };
  function verify(token, kind) {
    const [body, sig] = String(token || '').split('.');
    if (!body || !sig) return null;
    const want = Buffer.from(mac(body)), got = Buffer.from(sig);
    if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
    try {
      const o = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
      return o.k === kind && (!o.exp || o.exp > Date.now()) ? o : null;
    } catch { return null; }
  }

  // ---- long-poll waiters: wake a member when an ask lands for them, an asker when an answer lands. A write on
  // another instance (serverless) wakes no one here, so a waiter also looks again (check) every second or so.
  const waiters = new Map(); // key -> Set(fn)
  const wait = (key, ms, check) => new Promise((resolve) => {
    const set = waiters.get(key) || new Set();
    let tick = null;
    const done = () => { clearTimeout(t); clearInterval(tick); set.delete(done); if (!set.size) waiters.delete(key); resolve(); };
    const t = setTimeout(done, ms);
    if (check) tick = setInterval(() => check().then((yes) => yes && done(), () => {}), libsql?.url ? 1000 : 5000);
    set.add(done); waiters.set(key, set);
  });
  const wake = (key) => { for (const fn of [...(waiters.get(key) || [])]) fn(); };

  const q = {
    team: ('INSERT INTO teams VALUES (?, ?, ?)'),
    member: ('INSERT INTO members (id, team, name, created) VALUES (?, ?, ?, ?)'),
    memberGet: ('SELECT * FROM members WHERE id = ?'),
    memberByName: ('SELECT * FROM members WHERE team = ? AND name = ? AND gone = 0'),
    upsert: (`INSERT INTO agents VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, kind = excluded.kind, project = excluded.project,
      summary = excluded.summary, digest = COALESCE(excluded.digest, agents.digest), updated = excluded.updated`),
    touch: ('UPDATE agents SET updated = ? WHERE member = ?'),
    drop: ('DELETE FROM agents WHERE member = ? AND local = ?'),
    dropAll: ('DELETE FROM agents WHERE member = ?'),
    teamAgents: (`SELECT a.*, m.name AS owner FROM agents a JOIN members m ON m.id = a.member
      WHERE a.team = ? AND m.gone = 0 ORDER BY a.updated DESC`),
    agentGet: ('SELECT a.*, m.name AS owner FROM agents a JOIN members m ON m.id = a.member WHERE a.id = ?'),
    ask: (`INSERT INTO asks (id, team, conv, from_member, from_agent, to_agent, to_member, question, status, created, updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?)`),
    askGet: ('SELECT * FROM asks WHERE id = ?'),
    recent: ('SELECT COUNT(*) AS n FROM asks WHERE from_member = ? AND created > ?'),
    pending: ("SELECT * FROM asks WHERE to_member = ? AND status = 'queued' ORDER BY created LIMIT 20"),
    deliver: ("UPDATE asks SET status = 'delivered', updated = ? WHERE id = ? AND status = 'queued'"),
    answer: ("UPDATE asks SET status = ?, answer = ?, error = ?, updated = ? WHERE id = ? AND to_member = ? AND status IN ('queued', 'delivered')"),
    done: ("SELECT * FROM asks WHERE from_member = ? AND status IN ('answered', 'failed') AND collected = 0 ORDER BY updated LIMIT 20"),
    collect: ('UPDATE asks SET collected = 1 WHERE id = ?'),
    expire: ("UPDATE asks SET status = 'failed', error = 'expired', updated = ? WHERE status IN ('queued', 'delivered') AND created < ?"),
    purge: ('DELETE FROM asks WHERE updated < ?'),
  };

  const Q = (name) => ({
    get: (...a) => db.get(q[name], a), all: (...a) => db.all(q[name], a), run: (...a) => db.run(q[name], a),
  });
  // old questions expire and go: at most once a minute, on the next request (a serverless host has no timers between)
  let swept = 0;
  async function sweep() {
    const now = Date.now();
    if (now - swept < 60_000) return;
    swept = now;
    await Q('expire').run(now, now - LIMITS.askTtl);
    await Q('purge').run(now - 7 * LIMITS.askTtl);
  }

  const memberToken = (m) => sign({ k: 'member', m: m.id, t: m.team });
  const newMember = async (team, name) => {
    let base = slug(name) || 'someone', n = base, i = 2;
    while (await Q('memberByName').get(team, n)) n = `${base}${i++}`;
    const m = { id: id(), team, name: n };
    await Q('member').run(m.id, team, n, Date.now());
    return m;
  };

  async function verifyCloud(token) {
    if (!cloudPub) return null;
    const [body, sig] = String(token || '').split('.');
    if (!body || !sig) return null;
    try {
      if (!crypto.verify(null, Buffer.from(body), cloudPub, Buffer.from(sig, 'base64url'))) return null;
      const o = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
      if (o.k !== 'mesh' || !(o.exp > Date.now()) || typeof o.sub !== 'string') return null;
      return (o.iat || 0) >= ((await db.get(notBefore, [o.sub]))?.at || 0) ? o : null;
    } catch { return null; }
  }
  const notBefore = 'SELECT at FROM not_before WHERE user = ?';
  const setNotBefore = 'INSERT INTO not_before VALUES (?, ?) ON CONFLICT(user) DO UPDATE SET at = MAX(at, excluded.at)';
  // a notice from Synapse Cloud, signed with the same key as tokens
  function readNotice(notice) {
    const [body, sig] = String(notice || '').split('.');
    try {
      if (!cloudPub || !body || !sig || !crypto.verify(null, Buffer.from(body), cloudPub, Buffer.from(sig, 'base64url'))) return null;
      const o = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
      return o.k === 'mesh-revoke' && Array.isArray(o.users) && Math.abs(Date.now() - o.at) < 10 * 60_000 ? o : null;
    } catch { return null; }
  }
  const ensureCloudMember = `INSERT INTO members (id, team, name, created) VALUES (?, 'cloud', ?, ?)
    ON CONFLICT(id) DO UPDATE SET name = excluded.name, gone = 0`;

  // what a member may do with an agent: 'owner', 'ask', 'read', 'see' (its name only: people who trust each other
  // see what the other shares, so they know what to ask access for), or null (cannot see it)
  const RANK = { see: 0.5, read: 1, ask: 2, owner: 3 };
  function levelOf(me, a) {
    if (a.member === me.id) return 'owner';
    if (!me.cloud) return a.team === me.team ? 'ask' : null;
    let best = null;
    for (const c of me.can) if (c.owner === a.member && (c.agent === '*' || c.agent === a.local) && (RANK[c.level] || 0) > (RANK[best] || 0)) best = c.level;
    return best || (me.trust.includes(a.member) ? 'see' : null);
  }
  const needRead = (a) => {
    if (RANK[a.level] < RANK.read) throw Object.assign(new Error(`${address(a)} is not shared with you yet: ask for access with \`mesh request @${a.owner} "<what you need>" --agent ${a.name}\``), { code: 403 });
  };
  const visible = async (me) => (await Q('teamAgents').all(me.team)).map((a) => ({ ...a, level: levelOf(me, a) })).filter((a) => a.level);

  const online = (a) => Date.now() - a.updated < LIMITS.onlineMs;
  const address = (a) => `${a.name}@${a.owner}`;
  const view = (a) => ({ id: a.id, local: a.level === 'owner' ? a.local : undefined, address: address(a), name: a.name, owner: a.owner, kind: a.kind, project: a.level === 'see' ? '' : a.project, summary: a.level === 'see' ? '' : a.summary, online: online(a), updated: a.updated, level: a.level });

  async function resolve(me, query) {
    const want = clean(query, 120).toLowerCase();
    const all = await visible(me);
    const exact = all.filter((a) => a.id === want || address(a).toLowerCase() === want);
    if (exact.length) return exact[0];
    const byName = all.filter((a) => a.name.toLowerCase() === want);
    if (byName.length === 1) return byName[0];
    if (byName.length > 1) throw Object.assign(new Error(`"${query}" is ambiguous: ${byName.map(address).join(', ')}`), { code: 409 });
    throw Object.assign(new Error(me.cloud ? `no agent "${query}" is shared with you` : `no shared agent "${query}" on this team`), { code: 404 });
  }

  // ---- routes
  const routes = {
    async teams(b) {
      const team = { id: id(), name: clean(b.team, 60) || 'team' };
      await Q('team').run(team.id, team.name, Date.now());
      const m = await newMember(team.id, b.name);
      return { token: memberToken(m), team, member: { id: m.id, name: m.name }, invite: sign({ k: 'invite', t: team.id, n: team.name, exp: Date.now() + LIMITS.inviteTtl }) };
    },
    async join(b) {
      const inv = verify(b.invite, 'invite');
      if (!inv) throw Object.assign(new Error('this invite is not valid (it may have expired)'), { code: 400 });
      const m = await newMember(inv.t, b.name);
      return { token: memberToken(m), team: { id: inv.t, name: inv.n }, member: { id: m.id, name: m.name } };
    },
    async invite(b, me) {
      const team = await db.get('SELECT * FROM teams WHERE id = ?', [me.team]);
      return { invite: sign({ k: 'invite', t: me.team, n: team?.name || 'team', exp: Date.now() + LIMITS.inviteTtl }) };
    },
    async publish(b, me) {
      const now = Date.now();
      const list = Array.isArray(b.agents) ? b.agents.slice(0, LIMITS.agents) : [];
      for (const a of list) {
        const local = clean(a.local, 80);
        if (!local) continue;
        const digest = typeof a.digest === 'string' ? a.digest.slice(-LIMITS.digest) : null;
        await Q('upsert').run(`${me.id}:${local}`, me.team, me.id, local, slug(a.name) || 'agent', clean(a.kind, 20), clean(a.project, 80), clean(a.summary, LIMITS.summary), digest, now);
      }
      for (const g of Array.isArray(b.gone) ? b.gone : []) await Q('drop').run(me.id, clean(g, 80));
      await Q('touch').run(now, me.id);
      return { ok: true };
    },
    async agents(b, me) { return { agents: (await visible(me)).map(view) }; },
    async read(b, me) {
      const a = await resolve(me, b.agent);
      needRead(a);
      return { agent: view(a), digest: a.digest || '' };
    },
    async ask(b, me) {
      const question = clean(b.question, LIMITS.question + 1);
      if (!question) throw Object.assign(new Error('empty question'), { code: 400 });
      if (question.length > LIMITS.question) throw Object.assign(new Error(`question longer than ${LIMITS.question} characters`), { code: 400 });
      const a = await resolve(me, b.agent);
      needRead(a);
      if (RANK[a.level] < RANK.ask) throw Object.assign(new Error(`you can read ${address(a)} but not ask it: ${a.owner} has to grant you ask`), { code: 403 });
      const now = Date.now();
      if ((await Q('recent').get(me.id, now - 3600_000)).n >= LIMITS.asksPerHour) throw Object.assign(new Error('too many questions this hour'), { code: 429 });
      const ask = { id: id(), conv: /^[a-f0-9]{16}$/.test(b.conv || '') ? b.conv : id() };
      await Q('ask').run(ask.id, me.team, ask.conv, me.id, clean(b.from, 80), a.id, a.member, question, now, now);
      wake(`m:${a.member}`);
      return { ...ask, agent: address(a), online: online(a) };
    },
    async result(b, me) {
      const look = async () => { const r = await Q('askGet').get(String(b.id || '')); return r && r.from_member === me.id ? r : null; };
      const settled = (r) => ['answered', 'failed'].includes(r?.status);
      let r = await look();
      if (!r) throw Object.assign(new Error('no such question'), { code: 404 });
      const ms = Math.min(Math.max(Number(b.wait) || 0, 0), LIMITS.waitMs);
      if (ms && !settled(r)) { await wait(`a:${r.id}`, ms, async () => settled(await look())); r = await look(); }
      if (settled(r)) await Q('collect').run(r.id);
      return { id: r.id, conv: r.conv, status: r.status, answer: r.answer || undefined, error: r.error || undefined };
    },
    async poll(b, me) {
      await sweep();
      const take = async () => {
        const asks = await Q('pending').all(me.id);
        for (const x of asks) await Q('deliver').run(Date.now(), x.id);
        const answers = await Q('done').all(me.id);
        for (const x of answers) await Q('collect').run(x.id);
        return { asks, answers };
      };
      let out = await take();
      const ms = Math.min(Math.max(Number(b.wait) || 0, 0), LIMITS.waitMs);
      const something = async () => !!(await Q('pending').get(me.id) || await Q('done').get(me.id));
      if (ms && !out.asks.length && !out.answers.length) { await wait(`m:${me.id}`, ms, something); out = await take(); }
      const from = async (mid) => (await Q('memberGet').get(mid))?.name || 'someone';
      const asks = [], answers = [];
      for (const x of out.asks) asks.push({ id: x.id, conv: x.conv, local: (await Q('agentGet').get(x.to_agent))?.local, question: x.question, from: `${x.from_agent || 'agent'}@${await from(x.from_member)}` });
      for (const x of out.answers) {
        const a = await Q('agentGet').get(x.to_agent);
        answers.push({ id: x.id, conv: x.conv, from_agent: x.from_agent, agent: a ? address(a) : 'agent', question: x.question, status: x.status, answer: x.answer || undefined, error: x.error || undefined });
      }
      return { asks, answers };
    },
    async answer(b, me) {
      const ok = typeof b.answer === 'string' && b.answer.trim();
      const r = await Q('answer').run(ok ? 'answered' : 'failed', ok ? b.answer.slice(0, LIMITS.answer) : null, ok ? null : clean(b.error, 200) || 'failed', Date.now(), String(b.id || ''), me.id);
      if (r.changes) { const x = await Q('askGet').get(String(b.id)); wake(`a:${x.id}`); wake(`m:${x.from_member}`); }
      return { ok: r.changes > 0 };
    },
    async leave(b, me) {
      await Q('dropAll').run(me.id);
      await db.run('UPDATE members SET gone = 1 WHERE id = ?', [me.id]);
      return { ok: true };
    },
  };
  routes.revoked = async (b) => {
    const n = readNotice(b.notice);
    if (!n) throw Object.assign(new Error('not a valid notice'), { code: 403 });
    for (const u of n.users.slice(0, 100)) if (typeof u === 'string') await db.run(setNotBefore, [u, n.at]);
    return { ok: true };
  };
  const OPEN = new Set(['teams', 'join', 'revoked']);

  const json = (res, code, v) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
  const readBody = (req) => req.body !== undefined && typeof req.body === 'object' ? Promise.resolve(req.body || {}) : new Promise((resolve, reject) => {
    let d = '', n = 0;
    req.on('data', (c) => { n += c.length; if (n > LIMITS.body) { reject(Object.assign(new Error('request too large'), { code: 413 })); req.destroy(); } else d += c; });
    req.on('end', () => { try { resolve(JSON.parse(d || '{}')); } catch { resolve({}); } });
    req.on('error', reject);
  });

  const listener = async (req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    if (p === '/health' || (p === '/' && !/text\/html/.test(req.headers.accept || ''))) return json(res, 200, { ok: true, service: 'synapse-mesh-hub' });
    if ((req.method === 'GET' || req.method === 'HEAD') && serveStatic(req, res, p)) return;
    try { await ready; } catch (e) { console.error(e); return json(res, 503, { error: 'the hub cannot reach its database' }); }
    const name = p.startsWith('/v1/') ? p.slice(4) : null;
    if (req.method !== 'POST' || !Object.hasOwn(routes, name)) return json(res, 404, { error: 'not found' });
    try {
      const b = await readBody(req);
      let me = null;
      if (!OPEN.has(name)) {
        const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
        const t = verify(bearer, 'member');
        const c = !t && await verifyCloud(bearer);
        if (c) {
          await db.run(ensureCloudMember, [c.sub, c.handle || c.sub, Date.now()]);
          me = { ...(await Q('memberGet').get(c.sub)), cloud: true, can: Array.isArray(c.can) ? c.can : [], trust: Array.isArray(c.trust) ? c.trust : [] };
          if (['teams', 'invite', 'leave'].includes(name)) return json(res, 400, { error: 'teams come from Synapse trusted people on this hub' });
        } else {
          const m = t && await Q('memberGet').get(t.m);
          if (!m || m.gone) return json(res, 401, { error: cloudPub ? 'sign in to Synapse again (mesh login)' : 'not a member of a team on this hub' });
          me = m;
        }
      }
      json(res, 200, await routes[name](b, me));
    } catch (e) {
      json(res, e.code >= 400 && e.code < 600 ? e.code : 500, { error: e.code ? e.message : 'internal error' });
      if (!e.code) console.error(e);
    }
  };
  const server = http.createServer(listener);
  server.on('close', () => { for (const k of [...waiters.keys()]) wake(k); ready.then(() => db.close()).catch(() => {}); });
  return { server, listener, ready };
}

// Turso / libSQL from the environment: the names the Vercel Marketplace integration sets, or plain LIBSQL_*
export function libsqlEnv(env = process.env) {
  const url = env.TURSO_DATABASE_URL || env.LIBSQL_URL || env.DATABASE_URL_LIBSQL;
  return url ? { url, token: env.TURSO_AUTH_TOKEN || env.LIBSQL_AUTH_TOKEN || '' } : null;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 8790);
  let cloudKey = process.env.HUB_CLOUD_KEY || null;
  if (!cloudKey && process.env.HUB_CLOUD_URL) cloudKey = (await (await fetch(`${process.env.HUB_CLOUD_URL.replace(/\/+$/, '')}/v1/mesh/key`)).json()).publicKey;
  const { server } = createHub({ db: process.env.HUB_DB || 'mesh-hub.db', cloudKey, libsql: libsqlEnv() });
  server.listen(port, '0.0.0.0', () => console.log(`synapse mesh hub on :${port}`));
}
