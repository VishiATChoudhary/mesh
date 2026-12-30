// Accounts mode: sharing and asking between people. An agent belongs to a person and shows (by name) on the teams
// they chose, or on all their teams. Grants belong to the person, not a team: they work while the two are connected
// (a shared team or trust) and rest when they are not. Open access is per team and only where it was set by name.
// Trust alone shows nothing. Everything here is decided fresh on each request, so a change applies at once.
import crypto from 'node:crypto';
import { connected, pruneDisconnected } from './trust.mjs';
import { shareMail, requestMail } from './mail.mjs';

export const PEOPLE_SCHEMA = `
  CREATE TABLE IF NOT EXISTS uagents (
    id TEXT PRIMARY KEY, user TEXT, local TEXT, name TEXT, kind TEXT, project TEXT, summary TEXT, digest TEXT, updated INTEGER, teams TEXT, device TEXT, alias TEXT);
  CREATE INDEX IF NOT EXISTS uagents_user ON uagents (user);
  CREATE TABLE IF NOT EXISTS ugrants (
    id TEXT PRIMARY KEY, owner TEXT, agent TEXT, agent_name TEXT, to_user TEXT, level TEXT, expires INTEGER, created INTEGER);
  CREATE INDEX IF NOT EXISTS ugrants_to ON ugrants (to_user);
  CREATE INDEX IF NOT EXISTS ugrants_owner ON ugrants (owner);
  CREATE TABLE IF NOT EXISTS urequests (
    id TEXT PRIMARY KEY, from_user TEXT, to_user TEXT, agent TEXT, agent_name TEXT, about TEXT, level TEXT, status TEXT, created INTEGER, updated INTEGER);
  CREATE INDEX IF NOT EXISTS urequests_to ON urequests (to_user, created);
  CREATE INDEX IF NOT EXISTS urequests_from ON urequests (from_user, created);
  CREATE TABLE IF NOT EXISTS uopen (user TEXT, team TEXT, level TEXT, PRIMARY KEY (user, team));
  CREATE TABLE IF NOT EXISTS ustopped (user TEXT, local TEXT, PRIMARY KEY (user, local));
  CREATE TABLE IF NOT EXISTS ulocal (user TEXT, device TEXT, id TEXT, kind TEXT, project TEXT, title TEXT, at INTEGER, PRIMARY KEY (user, device, id));
  CREATE TABLE IF NOT EXISTS udevices (user TEXT, device TEXT, seen INTEGER, titles INTEGER, PRIMARY KEY (user, device));
  CREATE TABLE IF NOT EXISTS uorders (id TEXT PRIMARY KEY, user TEXT, device TEXT, local TEXT, name TEXT, created INTEGER);
  CREATE TABLE IF NOT EXISTS usignal (user TEXT PRIMARY KEY, v INTEGER);
`;

// the device (CLI token) that asked, so its answer goes back to the daemon that files it
export const PEOPLE_ALTERS = ['ALTER TABLE asks ADD COLUMN from_device TEXT', 'ALTER TABLE uagents ADD COLUMN device TEXT',
  'ALTER TABLE uagents ADD COLUMN alias TEXT', // a name the owner chose on the web: it wins over the one the machine publishes
  'ALTER TABLE uagents ADD COLUMN pinned INTEGER', // its teams were set on the web: they win over the ones the machine publishes
  'ALTER TABLE udevices ADD COLUMN lhash TEXT', 'ALTER TABLE udevices ADD COLUMN wrote INTEGER', // the session list last written, and when
  'ALTER TABLE users ADD COLUMN agent_limit INTEGER', 'ALTER TABLE orgs ADD COLUMN agent_limit INTEGER']; // more shared agents, given by hand

// how many agents one person can have on the Mesh at once. More is given by hand (users.agent_limit, or orgs.agent_limit
// for everyone in an org) to people who write to CONTACT
export const AGENT_LIMIT = 10;
export const CONTACT = 'hello@themesh.sh';
export const limitNote = (n) => `You can share up to ${n} agents at once. Stop sharing one first, or write to ${CONTACT} for more.`;

const KINDS = { claude: 'Claude Code', codex: 'Codex', cursor: 'Cursor', opencode: 'OpenCode', antigravity: 'Antigravity', copilot: 'Copilot', grokbot: 'Grok Bot', journal: 'Agent journal' };
export const PEOPLE_ROUTES = ['publish', 'agents', 'rename', 'read', 'ask', 'result', 'poll', 'answer', 'grant', 'grants', 'revoke', 'request', 'requests', 'respond', 'open', 'members', 'leave', 'share/team', 'share/drop', 'unshare', 'local/publish', 'local/list', 'local/share'];
// the kinds of session a machine lists on the web for now
const ACTIVE_KINDS = ['claude', 'codex', 'antigravity', 'grokbot', 'journal'];
const ONLINE_MS = 15 * 60_000, ORDER_MS = 10 * 60_000, BEAT_MS = 5 * 60_000; // online times are written at most every BEAT_MS

const fail = (code, message) => Object.assign(new Error(message), { code });
const RANK = { see: 0.5, read: 1, ask: 2, owner: 3 };
const better = (x, y) => ((RANK[y] || 0) > (RANK[x] || 0) ? y : x);
const marks = (list) => list.map(() => '?').join(',');

// handlers keyed by route name: (body, user) -> result; errors carry an HTTP code. user.device is the id of the CLI
// token that called (null for a browser): one account can run a daemon on several machines, and each one publishes,
// polls and collects answers only for its own sessions.
export function peopleRoutes(db, { wait, wake, hold = true, LIMITS, sweep = async () => {}, clean, slug, id, notify = async () => false }) {
  // everything that decides what one person reaches: their teams, who shares each, open teams, trust and grants
  async function reach(uid) {
    const mine = await db.all('SELECT t.id, t.name FROM members m JOIN teams t ON t.id = m.team WHERE m.user = ? AND m.gone = 0', [uid]);
    const names = new Map(mine.map((t) => [t.id, t.name]));
    const ids = [...names.keys()], shared = new Map(), open = new Map();
    if (ids.length) {
      for (const r of await db.all(`SELECT user, team FROM members WHERE gone = 0 AND user IS NOT NULL AND user != ? AND team IN (${marks(ids)})`, [uid, ...ids])) {
        if (!shared.has(r.user)) shared.set(r.user, new Set());
        shared.get(r.user).add(r.team);
      }
      for (const r of await db.all(`SELECT user, team, level FROM uopen WHERE team IN (${marks(ids)})`, ids)) open.set(`${r.user}:${r.team}`, r.level);
    }
    const trusted = new Set((await db.all("SELECT a, b FROM trust WHERE status = 'accepted' AND (a = ? OR b = ?)", [uid, uid])).map((r) => (r.a === uid ? r.b : r.a)));
    const grants = await db.all('SELECT owner, agent, level FROM ugrants WHERE to_user = ? AND (expires IS NULL OR expires > ?)', [uid, Date.now()]);
    return { id: uid, names, shared, open, trusted, grants };
  }
  // owner; else what the owner set for this person (a live grant, while connected), or failing that open access on a
  // team both are on where the agent shows; at least 'see' where it shows on a shared team; else nothing
  function levelOf(R, a) {
    if (a.user === R.id) return { level: 'owner', on: [], granted: false };
    const vis = a.teams ? JSON.parse(a.teams) : null;
    const on = [...(R.shared.get(a.user) || [])].filter((t) => !vis || vis.includes(t));
    let level = null, granted = false, set = null;
    if (R.shared.has(a.user) || R.trusted.has(a.user)) {
      // what the owner set for this one person wins over their teams' open access: a grant for this agent first, else
      // one for all their agents; 'none' closes it to them (still listed where a team shows it)
      const hits = R.grants.filter((g) => g.owner === a.user && (g.agent === '*' || g.agent === a.local));
      const own = hits.filter((g) => g.agent !== '*');
      set = (own.length ? own : hits).reduce((x, g) => (x === null || (RANK[g.level] || 0) > (RANK[x] || 0) ? g.level : x), null);
      if (set && set !== 'none') { level = set; granted = true; }
    }
    if (!set) for (const t of on) level = better(level, R.open.get(`${a.user}:${t}`));
    if (on.length) level = better(level, 'see');
    return { level, on, granted };
  }
  // everything about an agent but its digest (up to 60 kB each), which only reading it or answering for it needs
  const AGENT = 'SELECT a.id, a.user, a.local, a.name, a.kind, a.project, a.summary, a.updated, a.teams, a.device, a.alias, a.pinned, u.handle AS owner FROM uagents a JOIN users u ON u.id = a.user';
  const digestOf = async (a) => (await db.get('SELECT digest FROM uagents WHERE id = ?', [a.id]))?.digest || '';
  async function visible(R) {
    const owners = [...new Set([R.id, ...R.shared.keys(), ...R.grants.map((g) => g.owner)])];
    const rows = await db.all(`${AGENT} WHERE a.user IN (${marks(owners)}) ORDER BY a.updated DESC`, owners);
    return rows.map((a) => ({ ...a, ...levelOf(R, a) })).filter((a) => a.level).map((a) => ({ ...a, R }));
  }
  const online = (a) => Date.now() - a.updated < LIMITS.onlineMs;
  const address = (a) => `${a.name}@${a.owner}`;
  const view = (a) => {
    const owner = a.level === 'owner', see = a.level === 'see';
    // teams by name for people and the CLI, and by id (teamIds) for the dashboard: names repeat across orgs ("everyone")
    const teamIds = owner ? (a.teams ? JSON.parse(a.teams) : [...a.R.names.keys()]).filter((t) => a.R.names.has(t)) : a.on.filter((t) => a.R.names.has(t));
    const teams = teamIds.map((t) => a.R.names.get(t));
    return { id: a.id, local: owner ? a.local : undefined, address: address(a), name: a.name, owner: a.owner, kind: a.kind, project: see ? '' : a.project, summary: see ? '' : a.summary,
      online: online(a), updated: a.updated, level: a.level, teams, teamIds, ...(a.granted ? { granted: true } : {}) };
  };
  async function resolve(R, query) {
    const want = clean(query, 120).toLowerCase();
    const all = await visible(R);
    const exact = all.find((a) => a.id === want || address(a).toLowerCase() === want);
    if (exact) return exact;
    const byName = all.filter((a) => a.name.toLowerCase() === want);
    if (byName.length === 1) return byName[0];
    if (byName.length > 1) throw fail(409, `"${query}" is ambiguous: ${byName.map(address).join(', ')}`);
    throw fail(404, `no shared agent "${query}" you can see`);
  }
  const needRead = (a) => {
    if (RANK[a.level] < RANK.read) throw fail(403, `${address(a)} is not shared with you yet: ask for access with \`mesh request @${a.owner} "<what you need>" --agent ${a.name}\``);
  };

  // one of my teams by id, "org-slug/name" or a name that is unique among my teams
  const myTeams = (uid) => db.all('SELECT t.id, t.name, o.slug FROM members m JOIN teams t ON t.id = m.team LEFT JOIN orgs o ON o.id = t.org WHERE m.user = ? AND m.gone = 0', [uid]);
  const teamsCalled = (rows, raw) => {
    const want = clean(raw, 120).toLowerCase();
    return want ? rows.filter((t) => t.id === want || `${t.slug}/${t.name}`.toLowerCase() === want || String(t.name).toLowerCase() === want) : [];
  };
  const pickTeam = (rows, raw) => { const hit = teamsCalled(rows, raw); return hit.find((t) => t.id === raw) || (hit.length === 1 ? hit[0] : null); };
  async function myTeam(uid, raw) {
    const want = clean(raw, 120).toLowerCase();
    const hit = teamsCalled(await myTeams(uid), raw);
    if (!want || !hit.length) throw fail(400, `you are not on a team called "${clean(raw, 60)}" (\`mesh teams\` lists yours)`);
    if (hit.length > 1) throw fail(409, `more than one of your teams is called "${clean(raw, 60)}": write it as ${hit.map((t) => `${t.slug}/${t.name}`).join(' or ')}`);
    return hit[0];
  }
  // a person by @handle, only when connected to me: anyone else is "nobody" (their existence is not revealed)
  async function person(me, handle) {
    const h = String(handle || '').trim().replace(/^@/, '').toLowerCase();
    const u = h && await db.get('SELECT id, handle, name FROM users WHERE handle = ?', [h]);
    if (u && u.id === me.id) return u;
    if (!u || !(await connected(db, me.id, u.id))) throw fail(404, `nobody called @${h || '?'} shares a team with you or trusts you (\`mesh people\` lists them)`);
    return u;
  }

  // one of my shared sessions, by id or local id
  async function mineAgent(me, raw) {
    const key = clean(typeof raw === 'object' ? raw?.id : raw, 160);
    const a = key && await db.get('SELECT id, local, teams FROM uagents WHERE user = ? AND (id = ? OR local = ?)', [me.id, key, key]);
    if (!a) throw fail(404, 'no such shared session of yours');
    return a;
  }
  // the teams a session shows on now, as ids: null means all of mine
  const teamIdsOf = async (me, a) => {
    const now = (await myTeams(me.id)).map((t) => t.id);
    return a.teams ? JSON.parse(a.teams).filter((t) => now.includes(t)) : now;
  };

  async function makeGrant(me, b, ctx = {}) {
    const to = await person(me, b.to);
    if (to.id === me.id) throw fail(400, 'you already own your agents');
    let agent = '*', agentName = null, kind = null;
    if (b.agent && b.agent !== '*') {
      agent = clean(typeof b.agent === 'object' ? b.agent.id : b.agent, 80);
      const known = await db.get('SELECT local, name, kind FROM uagents WHERE user = ? AND (local = ? OR name = ?)', [me.id, agent, slug(agent)]);
      kind = known?.kind || null;
      agentName = slug(typeof b.agent === 'object' ? b.agent.name : '') || known?.name || slug(agent);
      if (known && agent === known.name) agent = known.local;
    }
    const level = ['ask', 'none'].includes(b.level) ? b.level : 'read';
    const hours = Number(b.hours);
    const expires = hours > 0 ? Date.now() + Math.min(hours, 24 * 365) * 3600_000 : null;
    const was = await db.get('SELECT id FROM ugrants WHERE owner = ? AND to_user = ? AND agent = ?', [me.id, to.id, agent]);
    const g = { id: was?.id || id(), owner: me.id, agent, agent_name: agentName, to_user: to.id, level, expires, created: Date.now() };
    if (was) await db.run('UPDATE ugrants SET level = ?, expires = ?, agent_name = ? WHERE id = ?', [level, expires, agentName, g.id]);
    else await db.run('INSERT INTO ugrants (id, owner, agent, agent_name, to_user, level, expires, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [g.id, g.owner, g.agent, g.agent_name, g.to_user, g.level, g.expires, g.created]);
    await wake(`m:${to.id}`);
    // the first time something is shared with them, they hear about it by email; changing the level later is quiet
    let mailed;
    if (!was && level !== 'none' && ctx.origin) {
      const from = me.name || me.handle;
      mailed = await notify(to.id, shareMail({ origin: ctx.origin, from, handle: me.handle, agent: agent === '*' ? null : agentName, kind: KINDS[kind] || kind, level, to: to.handle ? `@${to.handle}` : 'you' }));
    }
    return { ...g, owner_name: me.handle, to_name: to.handle, active: true, mailed };
  }
  const grantView = (g) => ({ id: g.id, owner: { handle: g.owner_name }, to: { handle: g.to_name }, agent: g.agent, agentName: g.agent_name, level: g.level, expiresAt: g.expires || null, active: Boolean(g.active) });
  const REQ = 'SELECT r.*, f.handle AS from_handle, f.name AS from_name, t.handle AS to_handle, t.name AS to_name FROM urequests r JOIN users f ON f.id = r.from_user JOIN users t ON t.id = r.to_user';
  const requestView = (r) => ({ id: r.id, from: { handle: r.from_handle, name: r.from_name }, to: { handle: r.to_handle, name: r.to_name }, about: r.about, level: r.level, agent: r.agent, agentName: r.agent_name, status: r.status, createdAt: r.created });

  // questions for this device's agents (and for agents gone since, so they fail at once instead of waiting to expire);
  // answers to the questions this device asked, or ones whose asking device is unknown
  const PENDING = `SELECT q.* FROM asks q LEFT JOIN uagents a ON a.id = q.to_agent WHERE q.to_member = ? AND q.team IS NULL AND q.status = 'queued'
    AND (a.id IS NULL OR a.device IS ? OR a.device IN (SELECT id FROM tokens WHERE user = q.to_member AND label LIKE 'agent:%')) ORDER BY q.created LIMIT 20`;
  // An agent that lives in an app or in the cloud keeps its journal on the hub (its key's /mcp) and has no machine
  // to answer for it: its owner's machines do, whichever polls first, from the journal handed over with the question.
  const hostedBy = async (a, me) => (a.kind === 'journal' && a.device && a.device !== (me.device || null)
    && await db.get("SELECT 1 FROM tokens WHERE id = ? AND user = ? AND label LIKE 'agent:%'", [a.device, me.id]) ? { name: a.name, digest: await digestOf(a) } : undefined);
  const DONE = `SELECT * FROM asks WHERE from_member = ? AND team IS NULL AND status IN ('answered', 'failed') AND collected = 0
    AND (from_device IS NULL OR from_device IS ?) ORDER BY updated LIMIT 20`;
  const SETTLE = "UPDATE asks SET status = ?, answer = ?, error = ?, updated = ? WHERE id = ? AND to_member = ? AND status IN ('queued', 'delivered')";
  const handleOf = async (uid) => (await db.get('SELECT handle FROM users WHERE id = ?', [uid]))?.handle || 'someone';

  async function agentLimit(uid) {
    const r = await db.get(`SELECT MAX(COALESCE(u.agent_limit, 0), COALESCE((SELECT MAX(o.agent_limit) FROM org_members m JOIN orgs o ON o.id = m.org WHERE m.user = u.id), 0)) AS n
      FROM users u WHERE u.id = ?`, [uid]);
    return Math.max(AGENT_LIMIT, Number(r?.n) || 0);
  }

  const routes = {
    async publish(b, me) {
      const now = Date.now();
      const list = (Array.isArray(b.agents) ? b.agents.slice(0, LIMITS.agents) : []).filter((a) => clean(a?.local, 80));
      // which teams see each agent: ids (or, from older clients, unambiguous names) of teams I am on now. A team I
      // left, or a name that no longer picks one team, is dropped: fewer teams, never all of them, and never an error
      // that would take every agent on this machine offline
      if (list.some((a) => a.teams != null && !Array.isArray(a.teams))) throw fail(400, 'teams is a list of team ids, or null for every team');
      const teamsOf = new Map();
      let mine = null;
      for (const a of list) {
        if (!Array.isArray(a.teams)) continue;
        mine ||= await myTeams(me.id);
        const ids = a.teams.slice(0, 50).map((t) => pickTeam(mine, t)).filter(Boolean).map((t) => t.id);
        teamsOf.set(a, JSON.stringify([...new Set(ids)]));
      }
      const device = me.device || null;
      // sessions the owner stopped sharing on the web stay off until this machine lets them go
      const stopped = new Set((await db.all('SELECT local FROM ustopped WHERE user = ?', [me.id])).map((r) => r.local));
      for (const g of Array.isArray(b.gone) ? b.gone : []) await db.run('DELETE FROM uagents WHERE user = ? AND local = ?', [me.id, clean(g, 80)]);
      // agents already on the Mesh stay; a new one joins only while the person is under their limit, so going over never
      // takes the ones they have offline
      const limit = await agentLimit(me.id);
      const have = new Set((await db.all('SELECT local FROM uagents WHERE user = ?', [me.id])).map((r) => r.local));
      const refused = [], writes = [], stale = now - BEAT_MS;
      for (const a of list) {
        const local = clean(a.local, 80);
        if (stopped.has(local)) continue;
        if (!have.has(local)) {
          if (have.size >= limit) { refused.push(local); continue; }
          have.add(local);
        }
        const digest = typeof a.digest === 'string' ? a.digest.slice(-LIMITS.digest) : null;
        // an agent that did not change is left alone, but for its heartbeat: workers send all of theirs each time
        writes.push([`INSERT INTO uagents (id, user, local, name, kind, project, summary, digest, updated, teams, device) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET name = COALESCE(uagents.alias, excluded.name), kind = excluded.kind, project = excluded.project, summary = excluded.summary,
          digest = COALESCE(excluded.digest, uagents.digest), updated = excluded.updated, teams = CASE WHEN uagents.pinned THEN uagents.teams ELSE excluded.teams END, device = excluded.device
          WHERE uagents.updated < ? OR uagents.name IS NOT COALESCE(uagents.alias, excluded.name) OR uagents.kind IS NOT excluded.kind OR uagents.project IS NOT excluded.project
          OR uagents.summary IS NOT excluded.summary OR (excluded.digest IS NOT NULL AND uagents.digest IS NOT excluded.digest)
          OR (uagents.pinned IS NULL AND uagents.teams IS NOT excluded.teams) OR uagents.device IS NOT excluded.device`,
        [`${me.id}:${local}`, me.id, local, slug(a.name) || 'agent', clean(a.kind, 20), clean(a.project, 80), clean(a.summary, LIMITS.summary), digest, now, teamsOf.get(a) ?? null, device, stale]]);
      }
      for (const g of Array.isArray(b.gone) ? b.gone : []) writes.push(['DELETE FROM ustopped WHERE user = ? AND local = ?', [me.id, clean(g, 80)]]);
      writes.push(['UPDATE uagents SET updated = ? WHERE user = ? AND device IS ? AND updated < ?', [now, me.id, device, stale]]); // only this machine is alive
      await db.batch(writes);
      return refused.length ? { ok: true, refused, limit, note: limitNote(limit) } : { ok: true };
    },
    // Active agents: a machine lists the sessions it has (kind, folder, when; a title only if its owner turned titles
    // on), and collects the ones its owner clicked Share on. Only the owner ever sees this list.
    async 'local/publish'(b, me) {
      if (!me.device) throw fail(400, 'only a machine signed in with `mesh login` lists its sessions');
      const now = Date.now();
      const list = (Array.isArray(b.sessions) ? b.sessions : []).slice(0, 100)
        .filter((x) => ACTIVE_KINDS.includes(x?.kind) && clean(x?.id, 80));
      const titles = b.titles === true;
      // Only the sessions that changed are written, at most once a minute: a list is up to a hundred rows, and an older
      // worker sends it every 15 seconds. Turning titles or the list off always goes through at once.
      const sum = crypto.createHash('sha1').update(JSON.stringify([titles, list])).digest('hex');
      const dev = await db.get('SELECT seen, titles, lhash, wrote FROM udevices WHERE user = ? AND device = ?', [me.id, me.device]);
      const same = dev?.lhash === sum;
      const later = Boolean(dev && !same && list.length && Boolean(dev.titles) === titles && now - (dev.wrote || 0) < 55_000);
      if (!same && !later) {
        const was = new Map((await db.all('SELECT id, kind, project, title, at FROM ulocal WHERE user = ? AND device = ?', [me.id, me.device])).map((r) => [r.id, r]));
        const rows = new Map(list.map((x) => { const i = clean(x.id, 80); return [i, [x.kind, clean(x.project, 80) || '', titles ? clean(x.title, 120) || '' : '', Math.min(Number(x.at) || 0, now)]]; }));
        const writes = [];
        for (const i of was.keys()) if (!rows.has(i)) writes.push(['DELETE FROM ulocal WHERE user = ? AND device = ? AND id = ?', [me.id, me.device, i]]);
        for (const [i, r] of rows) {
          const w = was.get(i);
          if (!w || w.kind !== r[0] || w.project !== r[1] || w.title !== r[2] || w.at !== r[3]) {
            writes.push([`INSERT INTO ulocal (user, device, id, kind, project, title, at) VALUES (?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(user, device, id) DO UPDATE SET kind = excluded.kind, project = excluded.project, title = excluded.title, at = excluded.at`, [me.id, me.device, i, ...r]]);
          }
        }
        await db.batch(writes);
        // after the rows, so a list that failed to land is sent again
        await db.run(`INSERT INTO udevices (user, device, seen, titles, lhash, wrote) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(user, device)
          DO UPDATE SET seen = excluded.seen, titles = excluded.titles, lhash = excluded.lhash, wrote = excluded.wrote`, [me.id, me.device, now, titles ? 1 : 0, sum, now]);
      } else if (now - dev.seen > BEAT_MS) await db.run('UPDATE udevices SET seen = ? WHERE user = ? AND device = ?', [now, me.id, me.device]);
      // the sessions the owner clicked Share on, for this machine: handed over once
      const orders = await db.all('SELECT id, local, name FROM uorders WHERE user = ? AND device = ? AND created >= ?', [me.id, me.device, now - ORDER_MS]);
      if (orders.length) await db.run(`DELETE FROM uorders WHERE id IN (${marks(orders)})`, orders.map((o) => o.id));
      return { ok: true, ...(later ? { later } : {}), orders: orders.map((o) => ({ local: o.local, name: o.name || null })) };
    },
    async 'local/list'(b, me) {
      const now = Date.now();
      const rows = await db.all(`SELECT l.*, d.seen, d.titles, t.label FROM ulocal l JOIN udevices d ON d.user = l.user AND d.device = l.device
        LEFT JOIN tokens t ON t.id = l.device WHERE l.user = ? AND d.seen > ? ORDER BY l.at DESC LIMIT 300`, [me.id, now - 7 * 24 * 3600_000]);
      const shared = new Set((await db.all('SELECT local FROM uagents WHERE user = ?', [me.id])).map((r) => r.local));
      const waiting = new Set((await db.all('SELECT local FROM uorders WHERE user = ? AND created > ?', [me.id, now - ORDER_MS])).map((r) => r.local));
      return { sessions: rows.map((r) => ({
        id: r.id, kind: r.kind, project: r.project, title: r.title || null, at: r.at, device: r.device, deviceName: r.label || 'a machine',
        online: now - r.seen < ONLINE_MS, titles: Boolean(r.titles), shared: shared.has(r.id), sharing: !shared.has(r.id) && waiting.has(r.id),
      })) };
    },
    async 'local/share'(b, me) {
      const local = clean(b.id, 80), device = clean(b.device, 80);
      const row = local && device && await db.get('SELECT l.id FROM ulocal l WHERE l.user = ? AND l.device = ? AND l.id = ?', [me.id, device, local]);
      if (!row) throw fail(404, 'no such session on your machines');
      const dev = await db.get('SELECT seen FROM udevices WHERE user = ? AND device = ?', [me.id, device]);
      if (!dev || Date.now() - dev.seen > ONLINE_MS) throw fail(409, 'that machine is offline: its Mesh worker shares it when it is back');
      const limit = await agentLimit(me.id);
      // on the Mesh now, plus the ones clicked Share on and still on their way
      const count = (await db.get(`SELECT (SELECT COUNT(*) FROM uagents WHERE user = ?1 AND local != ?2)
        + (SELECT COUNT(DISTINCT local) FROM uorders o WHERE o.user = ?1 AND o.local != ?2 AND o.created > ?3 AND NOT EXISTS (SELECT 1 FROM uagents a WHERE a.user = ?1 AND a.local = o.local)) AS n`,
        [me.id, local, Date.now() - ORDER_MS])).n;
      if (Number(count) >= limit) throw fail(403, limitNote(limit));
      await db.run('DELETE FROM ustopped WHERE user = ? AND local = ?', [me.id, local]); // sharing again on purpose
      await db.run('DELETE FROM uorders WHERE created < ? OR (user = ? AND local = ?)', [Date.now() - ORDER_MS, me.id, local]); // and the ones nobody collected
      await db.run('INSERT INTO uorders (id, user, device, local, name, created) VALUES (?, ?, ?, ?, ?, ?)', [id(), me.id, device, local, slug(b.name) || null, Date.now()]);
      await wake(`m:${me.id}`);
      return { ok: true };
    },
    async agents(b, me) { return { agents: (await visible(await reach(me.id))).map(view) }; },
    // the owner names one of their shared sessions; the name stays whatever the machine publishes afterwards
    async rename(b, me) {
      const key = clean(typeof b.agent === 'object' ? b.agent?.id : b.agent, 160);
      const a = key && await db.get('SELECT id, local FROM uagents WHERE user = ? AND (id = ? OR local = ?)', [me.id, key, key]);
      if (!a) throw fail(404, 'no such shared session of yours');
      const name = slug(b.name);
      if (!name) throw fail(400, 'give it a name: letters, digits and dashes');
      await db.run('UPDATE uagents SET alias = ?, name = ? WHERE id = ?', [name, name, a.id]);
      await db.run('UPDATE ugrants SET agent_name = ? WHERE owner = ? AND agent = ?', [name, me.id, a.local]);
      return { ok: true, name };
    },
    // the owner puts one of their sessions on a team or org (its everyone team), and may set what everyone there can do
    async 'share/team'(b, me) {
      const a = await mineAgent(me, b.agent);
      const team = await myTeam(me.id, b.team);
      const ids = await teamIdsOf(me, a);
      if (!ids.includes(team.id)) ids.push(team.id);
      await db.run('UPDATE uagents SET teams = ?, pinned = 1 WHERE id = ?', [JSON.stringify(ids), a.id]);
      if (['read', 'ask'].includes(b.level)) await db.run('INSERT INTO uopen (user, team, level) VALUES (?, ?, ?) ON CONFLICT(user, team) DO UPDATE SET level = excluded.level', [me.id, team.id, b.level]);
      return { ok: true, teams: ids };
    },
    // the owner takes one of their sessions off a team or org; people with a grant of their own keep it
    async 'share/drop'(b, me) {
      const a = await mineAgent(me, b.agent);
      const team = await myTeam(me.id, b.team);
      const ids = (await teamIdsOf(me, a)).filter((t) => t !== team.id);
      await db.run('UPDATE uagents SET teams = ?, pinned = 1 WHERE id = ?', [JSON.stringify(ids), a.id]);
      return { ok: true, teams: ids };
    },
    // the owner stops sharing a session from the web: it leaves Mesh now, and its machine's next publish does not bring it back
    async unshare(b, me) {
      const a = await mineAgent(me, b.agent);
      await db.run('INSERT INTO ustopped (user, local) VALUES (?, ?) ON CONFLICT(user, local) DO NOTHING', [me.id, a.local]);
      await db.run('DELETE FROM uagents WHERE id = ?', [a.id]);
      return { ok: true };
    },
    async read(b, me) {
      const a = await resolve(await reach(me.id), b.agent);
      needRead(a);
      return { agent: view(a), digest: await digestOf(a) };
    },
    async ask(b, me) {
      const question = clean(b.question, LIMITS.question + 1);
      if (!question) throw fail(400, 'empty question');
      if (question.length > LIMITS.question) throw fail(400, `question longer than ${LIMITS.question} characters`);
      const a = await resolve(await reach(me.id), b.agent);
      needRead(a);
      if (RANK[a.level] < RANK.ask) throw fail(403, `you can read ${address(a)} but not ask it: ${a.owner} has to grant you ask`);
      const now = Date.now();
      if ((await db.get('SELECT COUNT(*) AS n FROM asks WHERE from_member = ? AND created > ?', [me.id, now - 3600_000])).n >= LIMITS.asksPerHour) throw fail(429, 'too many questions this hour');
      const ask = { id: id(), conv: /^[a-f0-9]{16}$/.test(b.conv || '') ? b.conv : id() };
      await db.run(`INSERT INTO asks (id, team, conv, from_member, from_agent, to_agent, to_member, question, status, created, updated, from_device)
        VALUES (?, NULL, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?)`, [ask.id, ask.conv, me.id, clean(b.from, 80), a.id, a.user, question, now, now, me.device || null]);
      await wake(`m:${a.user}`);
      return { ...ask, agent: address(a), online: online(a) };
    },
    async result(b, me) {
      const look = async () => { const r = await db.get('SELECT * FROM asks WHERE id = ?', [String(b.id || '')]); return r && r.from_member === me.id ? r : null; };
      const settled = (r) => ['answered', 'failed'].includes(r?.status);
      let r = await look();
      if (!r) throw fail(404, 'no such question');
      const ms = Math.min(Math.max(Number(b.wait) || 0, 0), LIMITS.waitMs);
      if (ms && !settled(r)) { await wait(`a:${r.id}`, ms, async () => settled(await look())); r = await look(); }
      if (settled(r)) await db.run('UPDATE asks SET collected = 1 WHERE id = ?', [r.id]);
      return { id: r.id, conv: r.conv, status: r.status, answer: r.answer || undefined, error: r.error || undefined };
    },
    // A worker asks "anything for me?" with the change number it last saw. Every question, answer, share request,
    // grant or Share click for a person raises their number, so an unchanged one is answered at once, with one read.
    // A hub on one machine (hold) may keep the request open until something lands; a serverless one never holds.
    async poll(b, me) {
      const now = Date.now();
      await sweep();
      const at = await db.get('SELECT (SELECT v FROM usignal WHERE user = ?) AS v, (SELECT seen FROM udevices WHERE user = ? AND device = ?) AS seen', [me.id, me.id, me.device || null]);
      const v = Number(at.v || 0);
      // the poll is the machine's heartbeat: its agents and its sessions show as online for a while after it
      if (at.seen && now - at.seen > BEAT_MS) {
        await db.batch([['UPDATE udevices SET seen = ? WHERE user = ? AND device = ?', [now, me.id, me.device]],
          ['UPDATE uagents SET updated = ? WHERE user = ? AND device = ?', [now, me.id, me.device]]]);
      }
      const since = b.since === undefined || b.since === null ? null : Number(b.since);
      if (since === v && !hold) return { v, quiet: true, changed: false, held: false, asks: [], answers: [] };
      // a worker from before change numbers polls again the moment this returns: make it wait, idle (no reads)
      const ms0 = Math.min(Math.max(Number(b.wait) || 0, 0), LIMITS.waitMs);
      if (since === null && !hold && ms0) await new Promise((r) => setTimeout(r, ms0));
      const take = async () => {
        const asks = [], reaches = new Map();
        for (const x of await db.all(PENDING, [me.id, me.device || null])) {
          // access can end between asking and delivery: such a question is never handed to the worker
          if (!reaches.has(x.from_member)) reaches.set(x.from_member, await reach(x.from_member));
          const a = await db.get(`${AGENT} WHERE a.id = ?`, [x.to_agent]);
          if (!a || a.user !== me.id || !(RANK[levelOf(reaches.get(x.from_member), a).level] >= RANK.ask)) {
            await db.run(SETTLE, ['failed', null, 'access ended before it was answered', Date.now(), x.id, me.id]);
            await wake(`a:${x.id}`); await wake(`m:${x.from_member}`);
            continue;
          }
          await db.run("UPDATE asks SET status = 'delivered', updated = ? WHERE id = ? AND status = 'queued'", [Date.now(), x.id]);
          asks.push({ ...x, local: a.local, hosted: await hostedBy(a, me) });
        }
        const answers = await db.all(DONE, [me.id, me.device || null]);
        for (const x of answers) await db.run('UPDATE asks SET collected = 1 WHERE id = ?', [x.id]);
        return { asks, answers };
      };
      let out = await take();
      const ms = Math.min(Math.max(Number(b.wait) || 0, 0), LIMITS.waitMs);
      const something = async () => !!(await db.get(PENDING, [me.id, me.device || null]) || await db.get(DONE, [me.id, me.device || null]));
      if (ms && hold && !out.asks.length && !out.answers.length) { await wait(`m:${me.id}`, ms, something); out = await take(); }
      const asks = [], answers = [];
      for (const x of out.asks) asks.push({ id: x.id, conv: x.conv, local: x.local, question: x.question, from: `${x.from_agent || 'agent'}@${await handleOf(x.from_member)}`, ...(x.hosted ? { hosted: x.hosted } : {}) });
      for (const x of out.answers) {
        const a = await db.get(`${AGENT} WHERE a.id = ?`, [x.to_agent]);
        answers.push({ id: x.id, conv: x.conv, from_agent: x.from_agent, agent: a ? address(a) : 'agent', question: x.question, status: x.status, answer: x.answer || undefined, error: x.error || undefined });
      }
      // the number read before looking: anything that landed since raises it again, so the next poll looks again
      return { v, changed: since !== v, held: hold, asks, answers };
    },
    async answer(b, me) {
      const ok = typeof b.answer === 'string' && b.answer.trim();
      const r = await db.run(SETTLE, [ok ? 'answered' : 'failed', ok ? b.answer.slice(0, LIMITS.answer) : null, ok ? null : clean(b.error, 200) || 'failed', Date.now(), String(b.id || ''), me.id]);
      if (r.changes) { const x = await db.get('SELECT * FROM asks WHERE id = ?', [String(b.id)]); await wake(`a:${x.id}`); await wake(`m:${x.from_member}`); }
      return { ok: r.changes > 0 };
    },
    // leaving takes a team: an account is not one team, and the organization has its own way out
    async leave(b, me) {
      if (!b.team) throw fail(400, 'name the team to leave (`mesh teams` lists yours); `mesh org leave` leaves an organization, `mesh logout` signs this machine out');
      const t = await myTeam(me.id, b.team);
      if ((await db.get('SELECT everyone FROM teams WHERE id = ?', [t.id]))?.everyone) throw fail(400, 'everyone holds the whole organization: leave the org instead');
      await db.run('UPDATE members SET gone = 1, admin = 0 WHERE team = ? AND user = ? AND gone = 0', [t.id, me.id]);
      await pruneDisconnected(db, me.id);
      return { ok: true };
    },

    // ---- people and access
    async members(b, me) {
      const R = await reach(me.id);
      const ids = [...new Set([me.id, ...R.shared.keys(), ...R.trusted])];
      const users = await db.all(`SELECT id, handle, name FROM users WHERE id IN (${marks(ids)})`, ids);
      const agents = await visible(R);
      const out = users.map((u) => {
        const theirs = agents.filter((a) => a.user === u.id);
        const teamIds = u.id === me.id ? [...R.names.keys()] : [...(R.shared.get(u.id) || [])];
        const teams = teamIds.map((t) => R.names.get(t));
        return { handle: u.handle, name: u.name, you: u.id === me.id, teams, teamIds, trusted: R.trusted.has(u.id), shared: theirs.length, online: theirs.some(online) };
      });
      out.sort((x, y) => Number(y.you) - Number(x.you) || String(x.handle).localeCompare(String(y.handle)));
      return { members: out };
    },
    async grant(b, me, ctx) {
      const g = await makeGrant(me, b, ctx);
      return { grant: grantView(g), ...(g.mailed !== undefined ? { mailed: g.mailed } : {}) };
    },
    async grants(b, me) {
      const sel = 'SELECT g.*, o.handle AS owner_name, t.handle AS to_name FROM ugrants g JOIN users o ON o.id = g.owner JOIN users t ON t.id = g.to_user WHERE (g.expires IS NULL OR g.expires > ?)';
      const now = Date.now();
      const given = await db.all(`${sel} AND g.owner = ? ORDER BY g.created DESC`, [now, me.id]);
      const received = await db.all(`${sel} AND g.to_user = ? ORDER BY g.created DESC`, [now, me.id]);
      const live = async (g) => grantView({ ...g, active: await connected(db, g.owner, g.to_user) });
      return { given: await Promise.all(given.map(live)), received: await Promise.all(received.map(live)) };
    },
    async revoke(b, me) {
      const g = await db.get('SELECT id FROM ugrants WHERE id = ? AND (owner = ? OR to_user = ?)', [String(b.id || ''), me.id, me.id]);
      if (!g) throw fail(404, 'no such grant (`mesh grants` lists them)');
      await db.run('DELETE FROM ugrants WHERE id = ?', [g.id]);
      return { ok: true };
    },
    async request(b, me, ctx = {}) {
      const to = await person(me, b.to);
      if (to.id === me.id) throw fail(400, 'that is you');
      const about = clean(b.about, LIMITS.question);
      if (!about) throw fail(400, 'say what you need');
      const open = await db.get("SELECT COUNT(*) AS n FROM urequests WHERE from_user = ? AND to_user = ? AND status = 'pending'", [me.id, to.id]);
      if (open.n >= 20) throw fail(429, `you already have 20 open requests to ${to.handle}`);
      const rid = id(), now = Date.now();
      await db.run("INSERT INTO urequests (id, from_user, to_user, agent, agent_name, about, level, status, created, updated) VALUES (?, ?, ?, NULL, ?, ?, ?, 'pending', ?, ?)",
        [rid, me.id, to.id, b.agent ? slug(b.agent) : null, about, b.level === 'read' ? 'read' : 'ask', now, now]);
      await wake(`m:${to.id}`);
      const mailed = ctx.origin ? await notify(to.id, requestMail({ origin: ctx.origin, from: me.name || me.handle, question: about, to: `@${to.handle}` })) : undefined;
      return { request: requestView(await db.get(`${REQ} WHERE r.id = ?`, [rid])), ...(mailed !== undefined ? { mailed } : {}) };
    },
    async requests(b, me) {
      const incoming = await db.all(`${REQ} WHERE r.to_user = ? ORDER BY r.created DESC LIMIT 50`, [me.id]);
      const outgoing = await db.all(`${REQ} WHERE r.from_user = ? ORDER BY r.created DESC LIMIT 50`, [me.id]);
      return { incoming: incoming.map(requestView), outgoing: outgoing.map(requestView) };
    },
    async respond(b, me, ctx) {
      const r = await db.get(`${REQ} WHERE r.id = ?`, [String(b.id || '')]);
      if (!r || r.to_user !== me.id) throw fail(404, 'no such request to you (`mesh requests` lists them)');
      if (r.status !== 'pending') throw fail(409, `that request was already ${r.status}`);
      if (b.action === 'decline') {
        await db.run("UPDATE urequests SET status = 'declined', updated = ? WHERE id = ?", [Date.now(), r.id]);
        await wake(`m:${r.from_user}`);
        return { ok: true };
      }
      if (b.action !== 'grant') throw fail(400, 'action is grant or decline');
      const g = await makeGrant(me, { to: r.from_handle, agent: b.agent, level: b.level || r.level, hours: b.hours }, ctx);
      await db.run("UPDATE urequests SET status = 'granted', agent = ?, agent_name = ?, level = ?, updated = ? WHERE id = ?", [g.agent, g.agent_name, g.level, Date.now(), r.id]);
      await wake(`m:${r.from_user}`);
      return { ok: true, grant: grantView(g) };
    },
    // standing access for everyone on one named team; never implied, not even for the everyone team
    async open(b, me) {
      let team = null;
      if (b.team) team = await myTeam(me.id, b.team);
      if (b.set) {
        if (!team) throw fail(400, 'name the team: `mesh open ask --team <team>` (open access is per team, never implied)');
        const level = ['read', 'ask'].includes(b.level) ? b.level : null;
        if (level) await db.run('INSERT INTO uopen (user, team, level) VALUES (?, ?, ?) ON CONFLICT(user, team) DO UPDATE SET level = excluded.level', [me.id, team.id, level]);
        else await db.run('DELETE FROM uopen WHERE user = ? AND team = ?', [me.id, team.id]);
      }
      const rows = await db.all('SELECT o.team, o.level, t.name FROM uopen o JOIN teams t ON t.id = o.team JOIN members m ON m.team = o.team AND m.user = o.user AND m.gone = 0 WHERE o.user = ? ORDER BY t.name', [me.id]);
      return { level: (team && rows.find((r) => r.team === team.id)?.level) || null, teams: rows.map((r) => ({ team: r.name, level: r.level })) };
    },
  };
  return routes;
}
