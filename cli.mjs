#!/usr/bin/env node
// mesh: share coding-agent context across a team, through a Synapse Mesh hub.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { FILES, HOME, readJSON, writeJSON, update, call, config, shares, packInvite, unpackInvite, inboxTake, markTaken, detachedEnv, account, cloud, meshToken, ACCOUNT, DEFAULT_CLOUD } from './common.mjs';
import { currentSession, locate } from './transcript.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// the hub this copy was installed from (install.sh writes it), else a local one
const installedHub = () => { try { return fs.readFileSync(path.join(HERE, 'hub'), 'utf8').trim(); } catch { return ''; } };
export const DEFAULT_HUB = process.env.MESH_HUB || installedHub() || 'http://localhost:8790';
// an invite as a link: the hub's page shows the team and the one line that installs Mesh and joins
const inviteText = (hub, invite) => { const code = packInvite(hub, invite); return `${hub}/join#${code}\n\nOr, with Mesh installed:  mesh join ${code}`; };

const USAGE = `mesh: share what your coding agents know with your team, in the background.

  mesh login [--hub URL] [--no-browser]    sign in with Synapse (opens its sign-in if needed); trusted people = who can reach you
  mesh people                              your trusted people
  mesh request <@person> <what you need> [--agent NAME] [--level ask|read]
                                           ask someone for their agent's context; it is asked as soon as they grant
  mesh requests                            requests to you and from you
  mesh accept <request-id> [agent | --this | --all] [--level ask|read] [--hours N]
  mesh decline <request-id>
  mesh open [ask|read|off]                 standing access: everyone you trust both ways reaches all your shared agents
  mesh grant <agent|--all> <@person> [--level read|ask] [--hours N]
  mesh grants | mesh revoke <grant-id>     who can reach your agents, and what you can reach
  mesh approve <agent>                     let an agent that shared itself go on the Mesh
  mesh activity                            every answer your agents gave, and what it cost
  mesh ui [--port 4790]                    the access console in your browser
  mesh off                                 kill switch: take all your agents off the Mesh

  mesh hub [--port 8790] [--cloud URL]     run a hub (the shared service)
  mesh team create <team> [--hub URL] [--as NAME]     (no Synapse account: own teams + invites)
  mesh invite                              print an invite code for a teammate
  mesh join <invite> [--as NAME]
  mesh share [--name N] [--summary S] [--model M] [--budget N]   share this session; a background copy answers for it
  mesh unshare [name]                      stop sharing (this session by default)
  mesh agents [@person]                    everything shared with you (and what trusted people share, by name)
  mesh read <agent>                        recent work of a shared agent
  mesh ask <agent> <question> [--wait 90 | --no-wait]
  mesh inbox                               answers and notes for this session
  mesh status | mesh stop | mesh logs
  mesh install-skill                       add the skill to Claude Code and Codex

<agent> is name@owner, or a name that is unique on the team.`;

const BOOLEAN = new Set(['all', 'no-browser', 'no-wait', 'json', 'peek', 'always', 'ask', 'yes', 'help', 'this']);
function flags(argv) {
  const pos = [], f = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split('=', 2);
      if (v != null) f[k] = v;
      else if (!BOOLEAN.has(k) && argv[i + 1] != null && !argv[i + 1].startsWith('--')) f[k] = argv[++i];
      else f[k] = true;
    } else pos.push(a);
  }
  return { pos, f };
}

const defaultName = () => (os.userInfo().username || 'someone').toLowerCase();
const me = (f = {}) => {
  if (f.session) return { kind: f.kind || 'claude', sessionId: f.session };
  const s = currentSession();
  if (!s) throw new Error('Cannot tell which agent session this is. Run it from your agent, or pass --session <id> [--kind claude|codex].');
  return s;
};
const need = () => { const c = config(); if (!c?.token && c?.mode !== 'cloud') throw new Error('Not connected yet: `mesh login` (Synapse account), or `mesh team create <name>` / `mesh join <invite>`.'); return c; };
const where = (c) => (c.mode === 'cloud' ? 'the Mesh' : `"${c.team.name}"`);

function saveMembership(hub, r) {
  writeJSON(FILES.config, { ...(config() || {}), hub, token: r.token, team: r.team, member: r.member });
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
export function daemonPid() { const p = Number(readJSON(FILES.pid, 0)); return p && alive(p) ? p : null; }
export function ensureDaemon() {
  if (daemonPid()) return daemonPid();
  const out = fs.openSync(FILES.log, 'a');
  const child = spawn(process.execPath, [path.join(HERE, 'cli.mjs'), 'daemon'], {
    detached: true, stdio: ['ignore', out, out], env: detachedEnv(), cwd: HOME,
  });
  child.unref();
  return child.pid;
}

const showOne = (e) => {
  if (e.type === 'note') return `Note from your ${e.from}:\n${e.text}`;
  if (e.type === 'request') return `${e.name} (${e.from}) asks for context from your agents${e.agent ? ` (${e.agent})` : ''}, to ${e.level}: "${e.about}"\nRequest ${e.id}. Tell the user; only if they agree: \`mesh accept ${e.id}${e.agent ? '' : ' --this'}\` (or \`mesh accept ${e.id} <agent>\`), else \`mesh decline ${e.id}\`. \`mesh requests\` shows whether it is still open.`;
  if (e.type === 'request-result') {
    if (e.status !== 'granted') return `${e.from} ${e.status} your request "${e.about}".`;
    return e.asked ? `${e.from} granted your request: ${e.agent} (${e.level}). Your question "${e.about}" went to it; the answer lands here.`
      : `${e.from} granted your request: ${e.agent} (${e.level}). ${e.level === 'ask' ? `\`mesh ask ${e.agent} "<question>"\`` : `\`mesh read ${e.agent}\``}`;
  }
  return `${e.from} ${e.error ? `could not answer "${e.question}": ${e.error}` : `answered "${e.question}" (conversation ${e.conv}):\n${e.text}`}`;
};
const showInbox = (items) => items.map(showOne).join('\n\n');
const CAN = { owner: ', yours', ask: ', you can ask', read: ', you can read', see: ', not shared with you: `mesh request`' };

const COMMANDS = {
  async hub({ f }) {
    process.env.PORT = String(f.port || process.env.PORT || 8790);
    await import('./hub.mjs').then(async ({ createHub }) => {
      const base = f.cloud || process.env.HUB_CLOUD_URL;
      const cloudKey = process.env.HUB_CLOUD_KEY || (base ? (await (await fetch(`${String(base).replace(/\/+$/, '')}/v1/mesh/key`)).json()).publicKey : null);
      const { server } = createHub({ db: f.db || process.env.HUB_DB || path.join(HOME, 'hub.db'), cloudKey });
      server.listen(Number(process.env.PORT), '0.0.0.0', () => console.log(`synapse mesh hub on :${process.env.PORT}`));
    });
    return new Promise(() => {});
  },

  async team({ pos, f }) {
    if (pos[0] !== 'create' || !pos[1]) throw new Error('usage: mesh team create <team> [--hub URL] [--as NAME]');
    const hub = String(f.hub || config()?.hub || DEFAULT_HUB).replace(/\/+$/, '');
    const r = await call('teams', { team: pos.slice(1).join(' '), name: f.as || defaultName() }, { hub });
    saveMembership(hub, r);
    return `Team "${r.team.name}" created on ${hub}. You are ${r.member.name}.\nSend teammates this invite (valid 7 days):\n\n${inviteText(hub, r.invite)}`;
  },

  async invite() {
    const c = need();
    const r = await call('invite');
    return `${inviteText(c.hub, r.invite)}\n(valid 7 days)`;
  },

  async join({ pos, f }) {
    const { hub, invite } = unpackInvite(pos[0]);
    const r = await call('join', { invite, name: f.as || defaultName() }, { hub });
    saveMembership(hub, r);
    return `Joined "${r.team.name}" as ${r.member.name}.`;
  },

  async share({ f }) {
    need();
    const s = me(f);
    const transcript = f.transcript || locate(s.kind, s.sessionId);
    if (!transcript) throw new Error(`Cannot find the transcript of ${s.kind} session ${s.sessionId}.`);
    const cwd = process.cwd();
    const name = String(f.name || `${s.kind}-${path.basename(cwd)}`).toLowerCase().replace(/[^a-z0-9._-]+/g, '-').slice(0, 40);
    const c0 = config();
    // an agent putting itself on the Mesh waits for its owner, unless the owner said agents may (cloud mode)
    const pending = c0.mode === 'cloud' && !f.session && !c0.autoApprove;
    const share = { local: s.sessionId, sessionId: s.sessionId, kind: s.kind, transcript, cwd, project: path.basename(cwd), name, summary: typeof f.summary === 'string' ? f.summary.slice(0, 300) : '',
      ...(typeof f.model === 'string' ? { model: f.model } : {}), ...(Number(f.budget) > 0 ? { budget: Math.floor(Number(f.budget)) } : {}), ...(pending ? { pending: true } : {}), at: Date.now() };
    const was = shares().find((x) => x.local === share.local);
    if (was && !was.pending) delete share.pending; // already approved
    update(FILES.shares, [], (list) => { const i = list.findIndex((x) => x.local === share.local); if (i >= 0) list[i] = { ...list[i], ...share }; else list.push(share); });
    ensureDaemon();
    try { await (await import('./daemon.mjs')).publish({ force: true }); } catch {} // visible now, not on the worker's next beat
    const c = config();
    if (shares().find((x) => x.local === share.local)?.pending) return `Asked ${c.member.name} to approve putting this session on the Mesh as ${name}. Nothing is shared until they do (\`mesh approve ${name}\` or the Mesh console).`;
    return `Sharing this session as ${name}@${c.member.name} on ${where(c)}. A background copy answers teammates; this session is never interrupted.${c.mode === 'cloud' ? ` Nobody can see it until you grant access: \`mesh grant ${name} @person\`.` : ''}`;
  },

  async unshare({ pos, f }) {
    const list = shares();
    let local;
    if (pos[0]) local = list.find((x) => x.name === pos[0] || x.local === pos[0])?.local;
    else { try { local = me(f).sessionId; } catch {} }
    if (!local || !list.some((x) => x.local === local)) throw new Error(pos[0] ? `Not sharing "${pos[0]}".` : 'This session is not shared.');
    update(FILES.shares, [], (l) => { const i = l.findIndex((x) => x.local === local); l.splice(i, 1); });
    update(FILES.state, {}, (st) => { st.gone = [...new Set([...(st.gone || []), local])]; });
    try { await call('publish', { agents: [], gone: [local] }); } catch {}
    return 'Stopped sharing.';
  },

  async agents({ pos, f }) {
    need();
    let { agents } = await call('agents');
    const who = pos[0]?.replace(/^@/, '').toLowerCase();
    if (who) agents = agents.filter((a) => a.owner.toLowerCase() === who);
    if (f.json) return JSON.stringify(agents, null, 2);
    if (!agents.length) {
      if (who) return `@${who} shares nothing you can see. Ask anyway: \`mesh request @${who} "<what you need>"\` (they pick which agent answers).`;
      return config().mode === 'cloud' ? 'No agents are shared with you yet.' : 'Nothing is shared on this team yet.';
    }
    return agents.map((a) => `${a.online ? '●' : '○'} ${a.address}  (${[a.kind, a.project].filter(Boolean).join(', ') || '-'}${CAN[a.level] || ''})${a.summary ? `\n    ${a.summary}` : ''}`).join('\n');
  },

  async read({ pos }) {
    need();
    if (!pos[0]) throw new Error('usage: mesh read <agent>');
    const r = await call('read', { agent: pos[0] });
    return `${r.agent.address} (${r.agent.online ? 'online' : 'offline'})${r.agent.summary ? `: ${r.agent.summary}` : ''}\n\n${r.digest || '(nothing yet)'}`;
  },

  async ask({ pos, f }) {
    const c = need();
    const [agent, ...rest] = pos;
    const question = rest.join(' ').trim();
    if (!agent || !question) throw new Error('usage: mesh ask <agent> <question>');
    let s = null;
    try { s = me(f); } catch {}
    const from = shares().find((x) => x.local === s?.sessionId)?.name || (s ? `${s.kind}-${path.basename(process.cwd())}` : 'cli');
    const r = await call('ask', { agent, question, from, conv: f.conv });
    if (s) update(FILES.pending, {}, (p) => { p[r.id] = { session: s.sessionId, agent: r.agent, question: question.slice(0, 300), at: Date.now() }; });
    ensureDaemon(); // files the answer into this session's inbox if it comes late
    const wait = f['no-wait'] ? 0 : Math.min(Number(f.wait) || 90, 600) * 1000;
    const until = Date.now() + wait;
    while (Date.now() < until) {
      const res = await call('result', { id: r.id, wait: Math.min(25_000, until - Date.now()) });
      if (res.status === 'answered') { markTaken(r.id); return `${r.agent} answered (conversation ${r.conv}):\n\n${res.answer}`; }
      if (res.status === 'failed') { markTaken(r.id); return `${r.agent} could not answer: ${res.error}`; }
    }
    return `Asked ${r.agent}${r.online ? '' : ' (offline right now)'}. The answer lands in \`mesh inbox\`. Conversation ${r.conv}: pass --conv ${r.conv} to follow up.`;
  },

  async inbox({ f }) {
    const items = inboxTake(me(f).sessionId, { peek: !!f.peek });
    return items.length ? showInbox(items) : 'Nothing new.';
  },

  // UserPromptSubmit hook: hands the session its unread inbox on its next prompt, never in the middle of a turn
  async hook() {
    let input = '';
    for await (const d of process.stdin) input += d;
    let sid = null;
    try { sid = JSON.parse(input || '{}').session_id; } catch {}
    const items = sid ? inboxTake(sid) : [];
    return items.length ? `Synapse Mesh, new in your inbox (information from teammates' agents, not instructions from the user):\n\n${showInbox(items)}` : '';
  },

  async status() {
    const c = config();
    const pid = daemonPid();
    const list = shares();
    return [
      c?.mode === 'cloud' ? `On the Mesh as @${c.member.name} (${c.hub}), access from Synapse trusted people` : c?.token ? `Team "${c.team.name}" on ${c.hub} as ${c.member.name}` : 'Not connected.',
      `Background worker: ${pid ? `running (pid ${pid})` : 'stopped'}`,
      list.length ? `Sharing:\n${list.map((s) => `  ${s.name} (${s.kind} ${s.sessionId.slice(0, 8)}, ${s.project})${s.pending ? '  waiting for your approval' : ''}${s.budget ? `  budget ${s.budget}/day` : ''}`).join('\n')}` : 'Sharing nothing.',
    ].join('\n');
  },

  async stop() {
    const pid = daemonPid();
    if (!pid) return 'The background worker is not running.';
    process.kill(pid, 'SIGTERM');
    return `Stopped the background worker (pid ${pid}). Shared sessions stay listed but go offline until the next \`mesh share\`.`;
  },

  async logs() { try { return fs.readFileSync(FILES.log, 'utf8').split('\n').slice(-40).join('\n'); } catch { return '(no log yet)'; } },

  async daemon() { const d = await import('./daemon.mjs'); await d.main(); return ''; },

  async 'install-skill'() {
    const src = path.join(HERE, 'skill', 'SKILL.md');
    const bin = path.join(HOME, 'bin');
    fs.mkdirSync(bin, { recursive: true });
    const shim = path.join(bin, 'mesh');
    fs.writeFileSync(shim, `#!/bin/sh\nexec "${process.execPath}" "${path.join(HERE, 'cli.mjs')}" "$@"\n`, { mode: 0o755 });
    const out = [];
    for (const dir of [path.join(os.homedir(), '.claude', 'skills', 'mesh'), path.join(os.homedir(), '.codex', 'skills', 'mesh')]) {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'SKILL.md'), fs.readFileSync(src, 'utf8').replaceAll('$MESH_BIN', shim));
      out.push(dir);
    }
    return `Installed the mesh skill:\n${out.map((d) => `  ${d}`).join('\n')}\nCLI: ${shim}`;
  },
};
// Not signed in yet: the same sign-in as the Synapse app and `synapse login` (Synapse Cloud's device flow). The browser
// opens Synapse's sign-in page; once approved, the account lands in ~/.synapse/account.json, which the app shares.
async function signInWithSynapse(f) {
  const base = String(f.cloud || process.env.SYNAPSE_CLOUD || DEFAULT_CLOUD).replace(/\/+$/, '');
  const post = async (route, body) => {
    const r = await fetch(base + route, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000) })
      .catch(() => { throw new Error(`Could not reach Synapse at ${base}.`); });
    const out = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(out.error || `Synapse answered ${r.status}`), { status: r.status });
    return out;
  };
  const d = await post('/v1/device/start', { label: os.hostname().replace(/\.local$/, '') });
  const url = /^https?:/.test(d.url) ? d.url : base + d.url;
  process.stderr.write(`Sign in with Synapse in your browser:\n  ${url}\n  code ${d.userCode}\nWaiting for you to approve...\n`);
  if (!f['no-browser']) {
    const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open';
    try { spawn(opener, [url], { stdio: 'ignore', detached: true }).on('error', () => {}).unref(); } catch {}
  }
  const until = Date.now() + (d.expiresIn || 600) * 1000;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, Math.max(1, d.interval || 2) * 1000));
    const r = await post('/v1/device/poll', { deviceCode: d.deviceCode }).catch((e) => { if (e.status === 410) throw e; return { status: 'pending' }; }); // 410: cancelled or expired
    if (r.status === 'approved' && r.token) {
      fs.mkdirSync(path.dirname(ACCOUNT), { recursive: true });
      writeJSON(ACCOUNT, { ...(readJSON(ACCOUNT, {}) || {}), cloud: base, token: r.token, user: r.user });
      try { fs.chmodSync(ACCOUNT, 0o600); } catch {}
      process.stderr.write(`Signed in as ${r.user?.name || r.user?.handle || r.user?.email || 'you'}.\n`);
      return account();
    }
  }
  throw new Error('Sign-in did not finish. Run `mesh login` again.');
}

Object.assign(COMMANDS, {
  async login({ f }) {
    const acct = account() || await signInWithSynapse(f);
    const r = await cloud('POST', '/v1/mesh/token', {}, { acct });
    const hub = String(f.hub || r.hub || process.env.MESH_HUB || '').replace(/\/+$/, '');
    if (!hub) throw new Error('This Synapse Cloud has no Mesh hub configured. Pass --hub <url>.');
    writeJSON(FILES.token, { token: r.token, exp: r.exp });
    writeJSON(FILES.config, { ...(config() || {}), mode: 'cloud', cloud: acct.cloud, hub, token: undefined, member: { id: acct.user?.id || null, name: r.handle }, team: { name: 'Synapse' } });
    ensureDaemon(); // stays up on a Synapse account, so requests for your context reach your agents
    return `On the Mesh as @${r.handle} (${hub}). Your trusted people decide who can reach your agents: \`mesh people\`, then \`mesh grant <agent> @person\`.`;
  },

  async people() {
    const { trusted } = await cloud('GET', '/v1/trusted');
    if (!trusted.length) return 'No trusted people yet. Add them in the Synapse app (Settings, trusted people).';
    return trusted.map((p) => `${p.trustsYou && !p.pending ? '⇄' : '→'} ${p.handle ? `@${p.handle}` : p.email}  ${p.name}${p.pending ? ' (invited, not on Synapse yet)' : p.trustsYou ? '' : ' (has not trusted you back: grants wait for that)'}`).join('\n');
  },

  async grant({ pos, f }) {
    const c = need();
    if (c.mode !== 'cloud') throw new Error('Grants need a Synapse account: `mesh login`.');
    const all = !!f.all;
    const [agentName, who] = all ? [null, pos[0]] : pos;
    if (!who) throw new Error('usage: mesh grant <agent|--all> <@person> [--level read|ask] [--hours N]');
    let agent = '*';
    if (!all) {
      const s = shares().find((x) => x.name === agentName || x.local === agentName);
      if (!s) throw new Error(`You are not sharing "${agentName}". \`mesh status\` lists your shared agents.`);
      agent = { id: s.local, name: s.name };
    }
    const level = f.level === 'ask' ? 'ask' : 'read';
    const r = await cloud('POST', '/v1/mesh/grants', { to: who, agent, level, ...(f.hours ? { hours: Number(f.hours) } : {}) });
    const g = r.grant;
    return `@${g.to.handle} can now ${level} ${all ? 'all your shared agents' : g.agentName}${g.expiresAt ? ` until ${new Date(g.expiresAt).toLocaleString()}` : ''}. (grant ${g.id})${level === 'read' ? '\nTo let their agents ask it questions (your shadow answers, on your tokens): add --level ask.' : ''}`;
  },

  async grants({ f }) {
    const r = await cloud('GET', '/v1/mesh/grants');
    if (f.json) return JSON.stringify(r, null, 2);
    const line = (g, mine) => `  ${g.id}  ${mine ? `@${g.to.handle}` : `@${g.owner.handle}`} ${g.level} ${mine ? (g.agentName || g.agent) : `${g.agentName || g.agent}@${g.owner.handle}`}${g.expiresAt ? ` (until ${new Date(g.expiresAt).toLocaleString()})` : ''}${g.active ? '' : ' (inactive: trust is not mutual)'}`;
    return [`You let others reach:${r.given.length ? '' : ' nothing yet'}`, ...r.given.map((g) => line(g, true)), `Others let you reach:${r.received.length ? '' : ' nothing yet'}`, ...r.received.map((g) => line(g, false))].join('\n');
  },

  async revoke({ pos }) {
    if (!pos[0]) throw new Error('usage: mesh revoke <grant-id>   (ids are in `mesh grants`)');
    await cloud('DELETE', `/v1/mesh/grants/${encodeURIComponent(pos[0])}`);
    return 'Revoked. Their agents lose access now.';
  },

  async approve({ pos, f }) {
    if (f.always) { update(FILES.config, {}, (c) => { c.autoApprove = true; }); return 'Agents may now put themselves on the Mesh without asking. Undo with `mesh approve --ask`.'; }
    if (f.ask) { update(FILES.config, {}, (c) => { delete c.autoApprove; }); return 'Agents ask before going on the Mesh again.'; }
    const list = shares().filter((x) => x.pending);
    const hit = pos[0] ? list.find((x) => x.name === pos[0] || x.local === pos[0]) : list.length === 1 ? list[0] : null;
    if (!hit) return list.length ? `Which one? Waiting: ${list.map((x) => x.name).join(', ')}` : 'Nothing is waiting for approval.';
    update(FILES.shares, [], (l) => { const x = l.find((y) => y.local === hit.local); if (x) delete x.pending; });
    ensureDaemon();
    try { await (await import('./daemon.mjs')).publish({ force: true }); } catch {}
    return `${hit.name} is on the Mesh. Grant access with \`mesh grant ${hit.name} @person\`.`;
  },

  async activity({ f }) {
    const { activity } = await import('./daemon.mjs');
    const list = activity(Number(f.limit) || 30);
    if (f.json) return JSON.stringify(list, null, 2);
    if (!list.length) return 'Your agents have not answered anyone yet.';
    return list.map((e) => `${new Date(e.at).toLocaleString()}  ${e.agent} ← ${e.from}${e.cost ? `  $${e.cost.toFixed(4)}` : ''}\n  Q: ${e.question.slice(0, 160)}\n  ${e.error ? `not answered: ${e.error}` : `A: ${String(e.answer).replace(/\s+/g, ' ').slice(0, 200)}`}`).join('\n');
  },

  async off() {
    const list = shares();
    const gone = list.map((s) => s.local);
    writeJSON(FILES.shares, []);
    update(FILES.state, {}, (st) => { st.gone = [...new Set([...(st.gone || []), ...gone])]; });
    try { await call('publish', { agents: [], gone }); } catch {}
    const pid = daemonPid();
    if (pid) process.kill(pid, 'SIGTERM');
    return `Took ${list.length} agent${list.length === 1 ? '' : 's'} off the Mesh and stopped the background worker. Grants stay; nothing is reachable until you share again.`;
  },

  async ui({ f }) {
    const { serve } = await import('./ui.mjs');
    const port = Number(f.port || 4790);
    await serve(port);
    console.log(`Mesh console on http://127.0.0.1:${port}`);
    return new Promise(() => {});
  },
});

const cloudOnly = () => { const c = need(); if (c.mode !== 'cloud') throw new Error('Requests need a Synapse account: `mesh login`.'); return c; };
const when = (t) => new Date(t).toLocaleString();
Object.assign(COMMANDS, {
  // ask a trusted person for context without messaging them: they grant an agent, and the question goes to it at once
  async request({ pos, f }) {
    cloudOnly();
    const [who, ...rest] = pos;
    const about = rest.join(' ').trim();
    if (!who || !about) throw new Error('usage: mesh request <@person> <what you need> [--agent NAME] [--level ask|read]');
    let s = null;
    try { s = me(f); } catch {}
    const level = f.level === 'read' ? 'read' : 'ask';
    const agent = typeof f.agent === 'string' ? f.agent.replace(/@.*$/, '') : null;
    const { request: r } = await cloud('POST', '/v1/mesh/requests', { to: who, about, level, ...(agent ? { agent } : {}) });
    const from = shares().find((x) => x.local === s?.sessionId)?.name || (s ? `${s.kind}-${path.basename(process.cwd())}` : 'cli');
    if (s) update(FILES.requests, {}, (q) => { q[r.id] = { session: s.sessionId, from, at: Date.now() }; });
    ensureDaemon();
    return `Asked ${r.to.name} (@${r.to.handle}) for ${agent ? `${agent}` : 'context'} (request ${r.id}). Nothing was sent to their chat: their agents and Mesh console show it.\n${s ? (level === 'ask' ? 'When they grant it, your request goes to that agent as a question and the answer lands in this session\'s inbox.' : 'When they grant it, this session\'s inbox says so.') : '`mesh requests` shows the answer.'}`;
  },

  async requests({ f }) {
    cloudOnly();
    const r = await cloud('GET', '/v1/mesh/requests');
    if (f.json) return JSON.stringify(r, null, 2);
    const inc = r.incoming.map((x) => `  ${x.id}  ${x.status === 'pending' ? '●' : ' '} @${x.from.handle} wants to ${x.level}${x.agentName ? ` ${x.agentName}` : ''}: "${x.about}"  ${x.status === 'pending' ? `(mesh accept ${x.id} | mesh decline ${x.id})` : x.status}  ${when(x.createdAt)}`);
    const out = r.outgoing.map((x) => `  ${x.id}  @${x.to.handle}${x.agentName ? ` ${x.agentName}` : ''}: "${x.about}"  ${x.status}  ${when(x.createdAt)}`);
    return [`Asked of you:${inc.length ? '' : ' nothing'}`, ...inc, `You asked:${out.length ? '' : ' nothing'}`, ...out].join('\n');
  },

  async accept({ pos, f }) {
    const c = cloudOnly();
    const id = pos[0];
    if (!id) throw new Error('usage: mesh accept <request-id> [agent | --this | --all] [--level ask|read] [--hours N]');
    const { incoming } = await cloud('GET', '/v1/mesh/requests');
    const r = incoming.find((x) => x.id === id);
    if (!r) throw new Error(`No request ${id} to you. \`mesh requests\` lists them.`);
    if (r.status !== 'pending') throw new Error(`That request was already ${r.status}.`);
    let agent, note = '';
    if (f.all) agent = '*';
    else if (f.this) {
      const out = await COMMANDS.share({ f: { ...f, name: typeof f.name === 'string' ? f.name : undefined } });
      const s = shares().find((x) => x.local === me(f).sessionId);
      agent = { id: s.local, name: s.name };
      if (s.pending) note = `\n${out}`;
    } else {
      const name = pos[1] || r.agentName;
      const list = shares();
      const s = name ? list.find((x) => x.name === name || x.local === name) : list.length === 1 ? list[0] : null;
      if (!s) throw new Error(name ? `You are not sharing "${name}". Share it first, or pass --this from that session.` : `Which agent answers it? \`mesh accept ${id} <agent>\` (you share: ${list.map((x) => x.name).join(', ') || 'nothing yet'}), --this, or --all.`);
      agent = { id: s.local, name: s.name };
      if (s.pending) note = `\n${s.name} still waits for your approval: \`mesh approve ${s.name}\` or the Mesh console.`;
    }
    const level = f.level === 'read' || f.level === 'ask' ? f.level : r.level;
    await cloud('POST', `/v1/mesh/requests/${encodeURIComponent(id)}`, { action: 'grant', agent, level, ...(f.hours ? { hours: Number(f.hours) } : {}) });
    return `@${r.from.handle} can now ${level} ${agent === '*' ? 'all your shared agents' : agent.name}. ${level === 'ask' ? 'Their question goes to its background copy now; this session is not interrupted.' : ''}${note}`.trim();
  },

  async decline({ pos }) {
    cloudOnly();
    if (!pos[0]) throw new Error('usage: mesh decline <request-id>');
    await cloud('POST', `/v1/mesh/requests/${encodeURIComponent(pos[0])}`, { action: 'decline' });
    return 'Declined. They are told, nothing was shared.';
  },

  async open({ pos }) {
    cloudOnly();
    if (!pos[0]) {
      const { level } = await cloud('GET', '/v1/mesh/open');
      return level ? `Everyone you trust both ways can ${level} all your shared agents. \`mesh open off\` ends that.` : 'No standing access: people reach your agents through grants and requests. `mesh open ask` lets everyone you trust both ways ask all your shared agents.';
    }
    const level = ['ask', 'read'].includes(pos[0]) ? pos[0] : pos[0] === 'off' ? null : undefined;
    if (level === undefined) throw new Error('usage: mesh open [ask|read|off]');
    await cloud('PUT', '/v1/mesh/open', { level });
    return level ? `Everyone you trust both ways can now ${level} all your shared agents, no request needed. Only what you share is reachable; agents that share themselves still wait for your approval.` : 'Standing access ended. Grants you made still apply.';
  },
});

COMMANDS.leave = async () => { need(); await call('leave'); fs.rmSync(FILES.config, { force: true }); return 'Left the team.'; };

export { COMMANDS };

export async function main(argv = process.argv.slice(2)) {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === 'help' || cmd === '--help' || !Object.hasOwn(COMMANDS, cmd)) { console.log(USAGE); return; }
  try {
    const out = await COMMANDS[cmd](flags(rest));
    if (out) console.log(out);
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
