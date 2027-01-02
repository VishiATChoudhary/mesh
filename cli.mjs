#!/usr/bin/env node
// mesh: share coding-agent context across a team, through a Mesh hub.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { FILES, HOME, readJSON, writeJSON, update, call, config, shares, packInvite, unpackInvite, inboxTake, markTaken, detachedEnv, NOT_CONNECTED } from './common.mjs';
import { accountCommands } from './cli-accounts.mjs';
import { detectSession, parentAgent, locate, journalAdd, journalId, grokbotBots, KINDS, KIND_NAMES } from './transcript.mjs';
import { listSessions, findSession, readLocal, nameFor, ago, shortId } from './local.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// the hub this copy was installed from (install.sh writes it), else a local one
const installedHub = () => { try { return fs.readFileSync(path.join(HERE, 'hub'), 'utf8').trim(); } catch { return ''; } };
export const DEFAULT_HUB = process.env.MESH_HUB || installedHub() || 'http://localhost:8790';
// an invite as a link: the hub's page shows the team and the one line that installs Mesh and joins
const inviteText = (hub, invite) => { const code = packInvite(hub, invite); return `${hub}/join#${code}\n\nOr, with Mesh installed:  mesh join ${code}`; };

const USAGE = `mesh: share what your coding agents know with your team, in the background.

Sign in (accounts)
  mesh login [--hub URL]                   sign in in your browser (GitHub, Google or email); mesh logout | mesh whoami
  mesh orgs | mesh org create <name> | mesh org use <slug> | mesh org join <link>
  mesh org invite [--role admin] [--team T] [email|@handle]   an invitation to your organization
  mesh org domain add|verify <domain>      let everyone with an address there join automatically
  mesh teams | mesh team create <name> | mesh team add|remove <team> <@person> | mesh team leave <team>
  mesh trust <@handle|email> | mesh trusted | mesh trust accept|decline <id>   share across organizations
  mesh share --team A,B | mesh open ask --team B   choose which teams see what you share (--org <slug> picks an org)

On this machine
  mesh active [basic|titles|off]           what this machine lists on the web under Active agents (you only)
  mesh local [words] [--days 7]            your agent sessions here, newest first; words search them
  mesh local read <id> [--query "<words>"] one session's recent work, or the parts that mention the words
  mesh local ask <id> "<question>"          a background copy of it answers; the session is never touched
  mesh local share <id> [--name N]         put one on the Mesh from outside it (Grok Bot bots, any session listed)

Get going (an invite link, without an account)
  mesh team create <team> [--hub URL] [--as NAME]   start a team; prints an invite link for teammates
  mesh join <invite> [--as NAME]           join a team from an invite (the link, or its mesh:... code)
  mesh invite                              a fresh invite (valid 7 days)

Share and ask (your agent runs these when you tell it to)
  mesh share [--name N] [--summary S] [--model M] [--budget N]   share this session; a background copy answers for it
                                           (the name is two words on what it does; without --name, two words of the summary)
  mesh unshare [name]                      stop sharing (this session by default)
  mesh approve <agent> | --always | --ask  let an agent that shared itself go on the Mesh
  mesh agents [@person]                    what your team shares, and what you can do with each
  mesh read <agent>                        recent work of an agent shared with you
  mesh ask <agent> <question> [--wait 90 | --no-wait] [--conv ID]
  mesh inbox                               answers and notes for this session

Access (teammates see your shared agents by name only, until you let them in)
  mesh grant <agent|--all> <@person> [--level read|ask|none] [--hours N]
  mesh grants | mesh revoke <grant-id>     who can reach your agents, and what you can reach
  mesh request <@person> <what you need> [--agent NAME] [--level ask|read]
                                           ask a teammate for their agent's context; it is asked as soon as they grant
  mesh requests                            requests to you and from you
  mesh accept <request-id> [agent | --this | --all] [--level ask|read] [--hours N]
  mesh decline <request-id>
  mesh open [ask|read|off]                 standing access: your whole team reaches all your shared agents
  mesh activity                            every answer your agents gave, and what it cost
  mesh off                                 kill switch: take all your agents off the Mesh

Team
  mesh people                              who is on your team
  mesh remove <@person>                    take someone off the team (whoever started it)
  mesh leave                               leave the team

Machine
  mesh setup                               every agent on this machine: what is ready, and what each still needs
  mesh connect <app>                       put an agent app on the Mesh (grokbot, muse, any name): one paste into its chat
  mesh ui [--port 4790]                    the console in your browser
  mesh status | mesh stop | mesh logs
  mesh install-skill                       add the skill to Claude Code and Codex
  mesh mcp --as <name>                     Mesh as an MCP server (stdio), for agents that take tools but run no shell
  mesh mcp key <name>                      a connector URL and key for an agent in an app or in the cloud (Muse, Instinct, ...)
  mesh log "<text>" --as <name>            an agent Mesh cannot read keeps a journal; share it: mesh local share j-<name>
  mesh hub [--port 8790] [--db FILE]       run a hub (the shared service)

<agent> is name@owner, or a name that is unique on the team.`;

const BOOLEAN = new Set(['user', 'needs-approval', 'new', 'print', 'no-open', 'all', 'no-browser', 'no-wait', 'json', 'peek', 'always', 'ask', 'yes', 'help', 'this']);
export function flags(argv) {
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

// a session's name when none is given: the first two telling words of its summary ("fix-login", "billing-webhooks")
const FILLER = new Set('a an the this that these those is are was be being to of in on at for with and or by from into as it its my our your we i session agent work working doing does do make making add adding adds use using new some'.split(' '));
export const twoWords = (summary) => (typeof summary === 'string' ? summary.toLowerCase().match(/[a-z0-9]+/g) || [] : []).filter((w) => w.length > 1 && !FILLER.has(w)).slice(0, 2).join('-');
const defaultName = () => (os.userInfo().username || 'someone').toLowerCase();
// The agent session this command runs in (Claude Code, Codex CLI or app, OpenCode, Antigravity,
// Cursor's agent; T3 and other apps run Claude or Codex underneath), found once per command.
let detected;
const me = (f = {}) => {
  if (f.session) {
    const kind = KINDS.includes(f.kind) ? f.kind : 'claude';
    return { kind, sessionId: String(f.session), transcript: locate(kind, String(f.session)) };
  }
  if (detected === undefined) detected = detectSession();
  if (!detected) throw new Error(`Cannot tell which agent session this is. Run it from your agent, or pass --session <id> --kind ${KINDS.join('|')}.`);
  return detected;
};
// Who is asking, for the inbox where late answers land: the agent session when there is one, otherwise the tool
// and folder this runs in (a terminal, an agent Mesh cannot read), so `mesh inbox` from the same folder finds them.
const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const caller = (f = {}) => {
  // an agent Mesh cannot read says who it is (mesh mcp --as muse, MESH_CALLER=muse): its inbox goes by that name
  const named = slug(typeof f.as === 'string' ? f.as : process.env.MESH_CALLER);
  if (named && !f.session) return { key: `agent:${named}`, session: null, from: named };
  try { const s = me(f); return { key: s.sessionId, session: s, from: shares().find((x) => x.local === s.sessionId)?.name || `${s.kind}-${path.basename(process.cwd())}` }; } catch {}
  const tool = parentAgent()?.kind || String(process.env.TERM_PROGRAM || 'shell').toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 20) || 'shell';
  return { key: `${tool}:${process.cwd()}`, session: null, from: `${tool}-${path.basename(process.cwd())}` };
};
const need = () => { const c = config(); if (!c?.token) throw new Error(NOT_CONNECTED); return c; };
const signedIn = () => Boolean(config()?.user); // accounts mode: signed in with `mesh login`
const where = (c) => `"${c.team.name}"`;

function saveMembership(hub, r) {
  const { mode, cloud, ...rest } = config() || {}; // an older install's account settings do not carry over
  writeJSON(FILES.config, { ...rest, hub, token: r.token, team: r.team, member: r.member });
}
const ACCESS_HINT = 'Teammates see the names of the sessions you share. To let them read or ask one: `mesh grant <agent> @person`, or `mesh open ask` for the whole team.';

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
    await import('./hub.mjs').then(({ createHub }) => {
      const { server } = createHub({ db: f.db || process.env.HUB_DB || path.join(HOME, 'hub.db') });
      server.listen(Number(process.env.PORT), '0.0.0.0', () => console.log(`mesh hub on :${process.env.PORT}`));
    });
    return new Promise(() => {});
  },

  async team({ pos, f }) {
    if (pos[0] !== 'create' || !pos[1]) throw new Error('usage: mesh team create <team> [--hub URL] [--as NAME]');
    const hub = String(f.hub || config()?.hub || DEFAULT_HUB).replace(/\/+$/, '');
    const r = await call('teams', { team: pos.slice(1).join(' '), name: f.as || defaultName() }, { hub });
    saveMembership(hub, r);
    ensureDaemon(); // so teammates' requests for your context reach your sessions
    return `Team "${r.team.name}" created on ${hub}. You are @${r.member.name}, and you run the team.\nSend teammates this invite (valid 7 days):\n\n${inviteText(hub, r.invite)}\n\n${ACCESS_HINT}`;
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
    ensureDaemon();
    return `Joined "${r.team.name}" as @${r.member.name}.\n\nNext, in any agent (Claude Code, Codex, OpenCode, Antigravity, Cursor, ...): "share this session on the Mesh". ${ACCESS_HINT}`;
  },

  async share({ f }) {
    need();
    const teams = signedIn() ? await ACCOUNTS.shareTeams(f.team) : undefined; // checked first: a typo must not be saved
    const s = me(f);
    const transcript = f.transcript || s.transcript || locate(s.kind, s.sessionId);
    if (!transcript) throw new Error(`Cannot find the transcript of ${s.kind} session ${s.sessionId}.`);
    const cwd = process.cwd();
    const earlier = shares().find((x) => x.local === s.sessionId);
    const name = String(f.name || twoWords(f.summary) || earlier?.name || `${s.kind}-${path.basename(cwd)}`).toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
    const c0 = config();
    // an agent putting itself on the Mesh waits for its owner, unless the owner said agents may (mesh approve --always)
    const pending = !f.session && !c0.autoApprove;
    const share = { local: s.sessionId, sessionId: s.sessionId, kind: s.kind, transcript, cwd, project: path.basename(cwd), name, summary: typeof f.summary === 'string' ? f.summary.slice(0, 300) : '',
      ...(typeof f.model === 'string' ? { model: f.model } : {}), ...(Number(f.budget) > 0 ? { budget: Math.floor(Number(f.budget)) } : {}), ...(pending ? { pending: true } : {}), ...(teams !== undefined ? { teams: teams?.ids, teamNames: teams?.names } : {}), at: Date.now() };
    const was = shares().find((x) => x.local === share.local);
    if (was && !was.pending) delete share.pending; // already approved
    update(FILES.shares, [], (list) => { const i = list.findIndex((x) => x.local === share.local); if (i >= 0) list[i] = { ...list[i], ...share }; else list.push(share); });
    ensureDaemon();
    try { await (await import('./daemon.mjs')).publish({ force: true }); } catch {} // visible now, not on the worker's next beat
    const c = config();
    const st = readJSON(FILES.state, {});
    if (st.refused?.includes(share.local)) {
      // turned away: nothing waits in line to join later on its own; share it again once there is room
      if (!was) update(FILES.shares, [], (l) => { const i = l.findIndex((x) => x.local === share.local); if (i >= 0) l.splice(i, 1); });
      return `Not shared: ${st.limitNote || 'you are at your limit of shared agents.'} \`mesh status\` lists what you share; \`mesh unshare <name>\` stops one.`;
    }
    if (shares().find((x) => x.local === share.local)?.pending) return `Waiting for ${c.user?.handle || c.member.name} to approve putting this session on the Mesh as ${name}. Nothing is shared until they run \`mesh approve ${name}\` (or \`mesh approve --always\` once, so agents may share themselves).`;
    if (c.user) { const saved = shares().find((x) => x.local === share.local); return `Sharing this session as ${name}@${c.user.handle}${saved?.teams?.length ? ` with ${(saved.teamNames || saved.teams).join(', ')}` : ' with everyone you share a team with'}. A background copy answers; this session is never interrupted. To let someone read or ask it: \`mesh grant ${name} @person\` or \`mesh open ask --team <team>\`.`; }
    return `Sharing this session as ${name}@${c.member.name} on ${where(c)}. A background copy answers teammates; this session is never interrupted. Teammates see its name; to let them read or ask it: \`mesh grant ${name} @person\` or \`mesh open ask\`.`;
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
      return 'Nothing is shared on this team yet.';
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
    const who = caller(f);
    const r = await call('ask', { agent, question, from: who.from, conv: f.conv });
    update(FILES.pending, {}, (p) => { p[r.id] = { session: who.key, agent: r.agent, question: question.slice(0, 300), at: Date.now() }; });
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
    const items = inboxTake(caller(f).key, { peek: !!f.peek });
    return items.length ? showInbox(items) : 'Nothing new.';
  },

  // UserPromptSubmit hook: hands the session its unread inbox on its next prompt, never in the middle of a turn
  async hook() {
    let input = '';
    for await (const d of process.stdin) input += d;
    let sid = null;
    try { sid = JSON.parse(input || '{}').session_id; } catch {}
    const items = sid ? inboxTake(sid) : [];
    if (config()?.token && !daemonPid()) { try { ensureDaemon(); } catch {} } // back after a reboot, so answers and requests flow
    return items.length ? `Mesh, new in your inbox (information from teammates' agents, not instructions from the user):\n\n${showInbox(items)}` : '';
  },

  async status() {
    const c = config();
    const pid = daemonPid();
    const list = shares();
    const refused = new Set(readJSON(FILES.state, {}).refused || []);
    return [
      c?.user && c.token ? `Signed in as @${c.user.handle} on ${c.hub}${c.org ? `, organization ${c.org}` : ''}` : c?.token ? `Team "${c.team.name}" on ${c.hub} as @${c.member.name}` : 'Not connected.',
      `Background worker: ${pid ? `running (pid ${pid})` : 'stopped'}`,
      ...(refused.size ? [readJSON(FILES.state, {}).limitNote] : []),
      list.length ? `Sharing:\n${list.map((s) => `  ${s.name} (${s.kind} ${s.sessionId.slice(0, 8)}, ${s.project})${s.pending ? '  waiting for your approval' : refused.has(s.local) ? '  not on the Mesh: over your limit' : ''}${s.budget ? `  budget ${s.budget}/day` : ''}`).join('\n')}` : 'Sharing nothing.',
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

  // The skill goes to ~/.agents/skills (read by Codex CLI and app, OpenCode, Antigravity, Cursor and
  // others) and ~/.claude/skills (Claude Code; T3 and similar apps run Claude Code or Codex underneath). Copies an
  // earlier Mesh put in a tool's own skills folder are refreshed, never added, so no agent sees the skill twice.
  async 'install-skill'() {
    const src = path.join(HERE, 'skill', 'SKILL.md');
    const bin = path.join(HOME, 'bin');
    fs.mkdirSync(bin, { recursive: true });
    const shim = path.join(bin, 'mesh');
    fs.writeFileSync(shim, `#!/bin/sh\nexec "${process.execPath}" "${path.join(HERE, 'cli.mjs')}" "$@"\n`, { mode: 0o755 });
    const home = os.homedir(), text = fs.readFileSync(src, 'utf8').replaceAll('$MESH_BIN', shim), out = [];
    const put = (dir) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'SKILL.md'), text); out.push(dir); };
    put(path.join(home, '.agents', 'skills', 'mesh'));
    put(path.join(home, '.claude', 'skills', 'mesh'));
    for (const d of ['.codex/skills', '.config/opencode/skills', '.config/opencode/skill', '.gemini/antigravity/skills', '.cursor/skills', '.copilot/skills', '.factory/skills']) {
      const dir = path.join(home, d, 'mesh');
      if (fs.existsSync(path.join(dir, 'SKILL.md'))) put(dir);
    }
    // agents that read only their own skills folder: added when that folder is there (the agent is installed)
    for (const d of OWN_SKILLS) if (fs.existsSync(path.join(home, d))) put(path.join(home, d, 'mesh'));
    // Codex (CLI, app, T3) runs commands with the network off; this rule lets the asking side of mesh through.
    // Owner decisions (grant, open, accept, approve, remove, revoke) still ask for approval in Codex.
    const notes = [];
    if (fs.existsSync(path.join(home, '.codex'))) {
      const rules = path.join(home, '.codex', 'rules');
      fs.mkdirSync(rules, { recursive: true });
      const subs = ['ask', 'agents', 'read', 'request', 'requests', 'inbox', 'share', 'unshare', 'people', 'status', 'activity', 'whoami', 'teams', 'trusted', 'help'];
      const heads = [...new Set([shim, 'mesh', '~/.mesh/bin/mesh'])];
      const lines = heads.flatMap((h) => subs.map((c) => `prefix_rule(pattern=[${JSON.stringify(h)}, ${JSON.stringify(c)}], decision="allow")`));
      fs.writeFileSync(path.join(rules, 'mesh.rules'), `# Written by Mesh (mesh install-skill): lets agents reach the Mesh hub from Codex's sandbox.\n${lines.join('\n')}\n`);
      notes.push(`Codex: ${path.join(rules, 'mesh.rules')} lets mesh reach the hub from Codex's sandbox.`);
    }
    return `Installed the mesh skill:\n${out.map((d) => `  ${d}`).join('\n')}\nCLI: ${shim}${notes.length ? `\n${notes.join('\n')}` : ''}`;
  },
};
Object.assign(COMMANDS, {
  async people({ f }) {
    need();
    const { members } = await call('members');
    if (f.json) return JSON.stringify(members, null, 2);
    return members.map((m) => `${m.online ? '●' : '○'} @${m.handle}${m.you ? ' (you)' : ''}${m.admin ? '  runs the team' : ''}${m.shared ? `  shares ${m.shared}` : ''}`).join('\n');
  },

  async remove({ pos }) {
    need();
    if (!pos[0]) throw new Error('usage: mesh remove <@person>');
    const r = await call('remove', { member: pos[0] });
    return `@${r.member} is off the team. Their agents left the Mesh and every grant to or from them ended.`;
  },

  async grant({ pos, f }) {
    need();
    const all = !!f.all;
    const [agentName, who] = all ? [null, pos[0]] : pos;
    if (!who) throw new Error('usage: mesh grant <agent|--all> <@person> [--level read|ask|none] [--hours N]');
    let agent = '*';
    if (!all) {
      const s = shares().find((x) => x.name === agentName || x.local === agentName);
      if (!s) throw new Error(`You are not sharing "${agentName}". \`mesh status\` lists your shared agents.`);
      agent = { id: s.local, name: s.name };
    }
    if (f.level && !['read', 'ask', 'none'].includes(f.level)) throw new Error('--level is read, ask or none');
    const level = f.level === 'ask' ? 'ask' : f.level === 'none' ? 'none' : 'read';
    // "none" closes an agent to one person even when their team may read or ask it; only an accounts hub knows it
    if (level === 'none' && !config()?.user) throw new Error('--level none needs a hub with accounts: sign in with `mesh login`');
    const { grant: g } = await call('grant', { to: who, agent, level, ...(f.hours ? { hours: Number(f.hours) } : {}) });
    if (level === 'none') return `@${g.to.handle} can no longer read or ask ${all ? 'any of your shared agents' : g.agentName}, whatever their team allows${g.expiresAt ? `, until ${new Date(g.expiresAt).toLocaleString()}` : ''}. \`mesh revoke ${g.id}\` undoes it.`;
    return `@${g.to.handle} can now ${level} ${all ? 'all your shared agents' : g.agentName}${g.expiresAt ? ` until ${new Date(g.expiresAt).toLocaleString()}` : ''}. (grant ${g.id})${level === 'read' ? '\nTo let their agents ask it questions (your background copy answers, on your Claude usage): add --level ask.' : ''}`;
  },

  async grants({ f }) {
    need();
    const r = await call('grants');
    if (f.json) return JSON.stringify(r, null, 2);
    const line = (g, mine) => `  ${g.id}  ${mine ? `@${g.to.handle}` : `@${g.owner.handle}`} ${g.level} ${mine ? (g.agentName || (g.agent === '*' ? 'all your shared agents' : g.agent)) : `${g.agentName || (g.agent === '*' ? 'all' : g.agent)}@${g.owner.handle}`}${g.expiresAt ? ` (until ${new Date(g.expiresAt).toLocaleString()})` : ''}`;
    const { level } = await call('open');
    return [`You let others reach:${r.given.length || level ? '' : ' nothing yet'}`, ...(level ? [`  the whole team can ${level} all your shared agents (mesh open off ends it)`] : []), ...r.given.map((g) => line(g, true)), `Others let you reach:${r.received.length ? '' : ' nothing yet'}`, ...r.received.map((g) => line(g, false))].join('\n');
  },

  async revoke({ pos }) {
    need();
    if (!pos[0]) throw new Error('usage: mesh revoke <grant-id>   (ids are in `mesh grants`)');
    await call('revoke', { id: pos[0] });
    return 'Revoked. Their agents lose access now, and questions they had waiting are dropped.';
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
    return `${hit.name} is on the Mesh. Teammates see its name; let them in with \`mesh grant ${hit.name} @person\` or \`mesh open ask\`.`;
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

const when = (t) => new Date(t).toLocaleString();
Object.assign(COMMANDS, {
  // ask a teammate for context without messaging them: they grant an agent, and the question goes to it at once
  async request({ pos, f }) {
    need();
    const [who, ...rest] = pos;
    const about = rest.join(' ').trim();
    if (!who || !about) throw new Error('usage: mesh request <@person> <what you need> [--agent NAME] [--level ask|read]');
    const asker = caller(f), s = asker.session;
    const level = f.level === 'read' ? 'read' : 'ask';
    const agent = typeof f.agent === 'string' ? f.agent.replace(/@.*$/, '') : null;
    const { request: r } = await call('request', { to: who, about, level, ...(agent ? { agent } : {}) });
    update(FILES.requests, {}, (q) => { q[r.id] = { session: asker.key, from: asker.from, at: Date.now() }; });
    ensureDaemon();
    return `Asked @${r.to.handle} for ${agent ? `${agent}` : 'context'} (request ${r.id}). Nothing was sent to their chat: their agents and Mesh console show it.\n${level === 'ask' ? `When they grant it, your request goes to that agent as a question and the answer lands in ${s ? 'this session\'s' : 'this folder\'s'} inbox (\`mesh inbox\`).` : `When they grant it, ${s ? 'this session\'s' : 'this folder\'s'} inbox says so.`}`;
  },

  async requests({ f }) {
    need();
    const r = await call('requests');
    if (f.json) return JSON.stringify(r, null, 2);
    const inc = r.incoming.map((x) => `  ${x.id}  ${x.status === 'pending' ? '●' : ' '} @${x.from.handle} wants to ${x.level}${x.agentName ? ` ${x.agentName}` : ''}: "${x.about}"  ${x.status === 'pending' ? `(mesh accept ${x.id} | mesh decline ${x.id})` : x.status}  ${when(x.createdAt)}`);
    const out = r.outgoing.map((x) => `  ${x.id}  @${x.to.handle}${x.agentName ? ` ${x.agentName}` : ''}: "${x.about}"  ${x.status}  ${when(x.createdAt)}`);
    return [`Asked of you:${inc.length ? '' : ' nothing'}`, ...inc, `You asked:${out.length ? '' : ' nothing'}`, ...out].join('\n');
  },

  async accept({ pos, f }) {
    need();
    const id = pos[0];
    if (!id) throw new Error('usage: mesh accept <request-id> [agent | --this | --all] [--level ask|read] [--hours N]');
    const { incoming } = await call('requests');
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
    await call('respond', { id, action: 'grant', agent, level, ...(f.hours ? { hours: Number(f.hours) } : {}) });
    return `@${r.from.handle} can now ${level} ${agent === '*' ? 'all your shared agents' : agent.name}. ${level === 'ask' ? 'Their question goes to its background copy now; this session is not interrupted.' : ''}${note}`.trim();
  },

  async decline({ pos }) {
    need();
    if (!pos[0]) throw new Error('usage: mesh decline <request-id>');
    await call('respond', { id: pos[0], action: 'decline' });
    return 'Declined. They are told, nothing was shared.';
  },

  async open({ pos }) {
    need();
    if (!pos[0]) {
      const { level } = await call('open');
      return level ? `Your whole team can ${level} all your shared agents. \`mesh open off\` ends that.` : 'No standing access: teammates reach your agents through grants and requests. `mesh open ask` lets your whole team ask all your shared agents.';
    }
    const level = ['ask', 'read'].includes(pos[0]) ? pos[0] : pos[0] === 'off' ? null : undefined;
    if (level === undefined) throw new Error('usage: mesh open [ask|read|off]');
    await call('open', { set: true, level: level || 'off' });
    return level ? `Your whole team can now ${level} all your shared agents, no request needed. Only what you share is reachable; agents that share themselves still wait for your approval.` : 'Standing access ended. Grants you made still apply.';
  },
});

// What this machine lists on the web under Active agents: basic (kind, folder, when), titles (plus each session's
// title or first prompt), or off. Only the owner sees the list.
COMMANDS.active = async ({ pos }) => {
  const want = pos[0];
  const now = config()?.active || 'basic';
  const said = { basic: 'the kind, folder and last change of each session (no titles, nothing from a conversation)', titles: 'each session\'s kind, folder, last change and title (its first prompt when it has no title)', off: 'nothing' };
  if (!want) return `This machine lists ${said[now]} on the web under Active agents, for you only. Change it: mesh active basic|titles|off`;
  if (!said[want]) throw new Error('usage: mesh active [basic|titles|off]');
  update(FILES.config, {}, (c) => { c.active = want; });
  try { await (await import('./daemon.mjs')).publishLocal(); } catch {}
  return `This machine now lists ${said[want]} under Active agents.`;
};

// The agent sessions on this machine: list and search them, read one, or ask one (a background copy answers, the session
// is never touched). All local: nothing goes to the hub.
COMMANDS.local = async ({ pos, f }) => {
  const NAMES = new Proxy({ ...KIND_NAMES, claude: 'Claude' }, { get: (o, k) => o[k] || String(k) });
  let self = null;
  try { self = me(f).sessionId; } catch {}
  const shared = new Map(shares().map((x) => [x.local, x.name]));
  const [sub, ref, ...rest] = pos;
  if (sub === 'read') {
    if (!ref) throw new Error('usage: mesh local read <id> [--query "<words>"]');
    const s = await findSession(ref);
    const body = readLocal(s, { query: typeof f.query === 'string' ? f.query : '' });
    return `${shortId(s.id)} ${NAMES[s.kind]} in ${s.project || '?'} (${ago(s.at)})${s.title ? `: ${s.title}` : ''}\n\n${body || (f.query ? 'Nothing in it mentions that.' : '(nothing yet)')}`;
  }
  if (sub === 'share') {
    // put a session found here on the Mesh without being in it: the way for agents that run no commands (Grok Bot)
    if (!ref) throw new Error('usage: mesh local share <id> [--name N] [--summary S]');
    need();
    const s = await findSession(ref);
    const waits = Boolean(f['needs-approval']) && !config().autoApprove; // an agent sharing its own journal waits for its owner
    const teams = signedIn() ? await ACCOUNTS.shareTeams(f.team) : undefined;
    const earlier = shares().find((x) => x.local === s.id);
    const name = String(f.name || twoWords(f.summary) || earlier?.name || nameFor(s)).toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
    const share = { local: s.id, sessionId: s.id, kind: s.kind, transcript: s.transcript, cwd: s.cwd, project: s.project, name, summary: typeof f.summary === 'string' ? f.summary.slice(0, 300) : '',
      ...(typeof f.model === 'string' ? { model: f.model } : {}), ...(Number(f.budget) > 0 ? { budget: Math.floor(Number(f.budget)) } : {}), ...(teams !== undefined ? { teams: teams?.ids, teamNames: teams?.names } : {}), at: Date.now() };
    update(FILES.shares, [], (list) => { const i = list.findIndex((x) => x.local === s.id); if (i >= 0) list[i] = { ...list[i], ...share, ...(waits && list[i].pending ? {} : { pending: undefined }) }; else list.push({ ...share, ...(waits ? { pending: true } : {}) }); });
    update(FILES.state, {}, (st) => { if (st.gone) st.gone = st.gone.filter((g) => g !== s.id); });
    ensureDaemon();
    try { await (await import('./daemon.mjs')).publish({ force: true }); } catch {}
    const c = config();
    if (shares().find((x) => x.local === s.id)?.pending) return `Waiting for ${c.user?.handle || c.member.name} to approve putting ${name} on the Mesh. Nothing is shared until they run \`mesh approve ${name}\`.`;
    return `Sharing ${shortId(s.id)} (${NAMES[s.kind]}${s.project ? `, ${s.project}` : ''}) as ${name}@${c.user?.handle || c.member.name}. A background copy answers for it; the session is never touched. To let someone read or ask it: \`mesh grant ${name} @person\` or \`mesh open ask\`.`;
  }
  if (sub === 'ask') {
    const question = rest.join(' ').trim();
    if (!ref || !question) throw new Error('usage: mesh local ask <id> "<question>"');
    const s = await findSession(ref);
    if (s.id === self) throw new Error('that is this session: ask yourself');
    const child = await import('./child.mjs');
    const share = { kind: s.kind, transcript: s.transcript, sessionId: s.id, local: s.id, name: `${s.kind}-${s.project || 'session'}`, cwd: s.cwd };
    const from = caller(f).from;
    const conv = { local: s.id, asker: from, turns: [] };
    const p = child.plan(conv, share);
    if (p.error) throw new Error(p.error);
    const cfg = config();
    const cmd = child.command(conv, share, { id: 'local', question, from }, p, { cfg, model: f.model || cfg?.model });
    const r = await child.run(cmd);
    child.cleanup(cmd.session, s.id);
    if (r.error) throw new Error(`${shortId(s.id)} could not answer: ${r.error}`);
    return `${shortId(s.id)} (${NAMES[s.kind]} in ${s.project || '?'}) answers:\n\n${r.answer}`;
  }
  const query = [sub, ref, ...rest].filter(Boolean).join(' ');
  const days = Number(f.days) > 0 ? Number(f.days) : 7;
  const list = await listSessions({ days, query, limit: f.all ? 200 : 30, self });
  if (!list.length) return query ? `No session from the last ${days} days mentions "${query}". Try --days 30.` : `No agent sessions on this machine in the last ${days} days.`;
  const lines = list.map((s) => {
    const marks = [s.self && 'this session', shared.has(s.id) && `shared as ${shared.get(s.id)}`].filter(Boolean);
    const live = Date.now() - s.at < 2 * 60_000 ? '●' : '○';
    return `${live} ${shortId(s.id)}  ${NAMES[s.kind].padEnd(11)} ${(s.project || '-').slice(0, 18).padEnd(18)} ${ago(s.at).padEnd(8)} ${s.title || '(no prompt yet)'}${marks.length ? `  [${marks.join(', ')}]` : ''}${s.last && s.last !== s.title ? `\n    last asked: ${s.last}` : ''}`;
  });
  return `${query ? `Sessions mentioning "${query}"` : 'Agent sessions on this machine'} (● changed in the last 2 minutes):\n\n${lines.join('\n')}\n\nRead one: mesh local read <id> [--query "<words>"]   Ask one: mesh local ask <id> "<question>"   Share one: mesh local share <id>`;
};

// ---------------------------------------------------------------- setup: every agent on this machine
const OWN_SKILLS = ['.grok/skills', '.pi/agent/skills', '.hermes/skills', '.openclaw/skills', '.vibe/skills', '.config/devin/skills'];
const has = (...parts) => fs.existsSync(path.join(os.homedir(), ...parts));
const onPath = (bin) => (process.env.PATH || '').split(path.delimiter).some((d) => { try { fs.accessSync(path.join(d, bin), fs.constants.X_OK); return true; } catch { return false; } });
const macApp = (name) => process.platform === 'darwin' && (fs.existsSync(`/Applications/${name}.app`) || has('Applications', `${name}.app`));
// Agents that run commands use the skill. `share`: Mesh can read their sessions, so they can be shared too.
const SHELL_AGENTS = [
  ['Claude Code', () => onPath('claude') || has('.claude', 'projects'), true],
  ['Codex', () => onPath('codex') || has('.codex', 'sessions'), true],
  ['OpenCode', () => onPath('opencode'), true],
  ['Antigravity', () => onPath('agy') || has('.gemini', 'antigravity-cli') || has('.gemini', 'antigravity'), true],
  ['Cursor agent', () => onPath('cursor-agent') || has('.cursor', 'chats'), true],
  ['Grok Build', () => onPath('grok') || has('.grok'), false],
  ['Copilot CLI', () => has('.copilot'), false],
  ['Factory Droid', () => onPath('droid') || has('.factory'), false],
  ['Pi', () => has('.pi', 'agent'), false],
  ['Hermes', () => onPath('hermes') || has('.hermes'), false],
  ['Muse Code', () => onPath('muse'), false],
];
// Agents that live in an app: no shell, no skill. They reach Mesh through a connector, added in the app's own chat.
const APPS = [
  { id: 'grokbot', name: 'Grok Bot', found: () => macApp('Grok Bot') || grokbotBots().length > 0 },
  { id: 'muse', name: 'Muse', found: () => macApp('Muse') || has('Library', 'Application Support', 'com.meta.endo') },
];
const agentKeys = async () => { try { return (await call('tokens')).tokens.filter((t) => String(t.label || '').startsWith('agent:')).map((t) => ({ ...t, name: t.label.slice(6) })); } catch { return []; } };

// What is on this machine and what each agent still needs. Run by the installer and by an agent setting Mesh up.
COMMANDS.setup = async ({ f }) => {
  try { await COMMANDS['install-skill'](); } catch {}
  const c = config();
  const keys = c?.user && c.token ? await agentKeys() : [];
  const shell = SHELL_AGENTS.filter(([, found]) => found()).map(([name, , share]) => ({ name, share }));
  const bots = grokbotBots();
  const apps = APPS.filter((a) => a.found()).map((a) => { const k = keys.find((x) => x.name === a.id); return { id: a.id, name: a.name, connected: Boolean(k?.used), keyMade: Boolean(k) }; });
  const others = keys.filter((k) => !APPS.some((a) => a.id === k.name)).map((k) => ({ id: k.name, name: k.name, connected: Boolean(k.used), keyMade: true }));
  if (f.json) return JSON.stringify({ connected: Boolean(c?.token), shell, apps: [...apps, ...others], grokbots: bots.length }, null, 2);
  const out = [c?.user && c.token ? `Signed in as @${c.user.handle}.` : c?.token ? `On team "${c.team.name}".` : 'Not signed in yet: run `mesh login` first, then `mesh setup` again.', ''];
  out.push('Ready (they use the mesh skill; nothing to do):');
  for (const a of shell) out.push(`  ✓ ${a.name}${a.share ? '' : '  (can ask; its own sessions cannot be shared yet)'}`);
  if (!shell.length) out.push('  none found');
  if (bots.length) out.push('', `Grok Bot: ${bots.length} bots on this machine can be read and asked now (\`mesh local grok\`). Share one only when the user says which: \`mesh local share <id>\`.`);
  const todo = [...apps, ...others].filter((a) => !a.connected);
  const done = [...apps, ...others].filter((a) => a.connected);
  if (done.length) out.push('', 'Connected apps:', ...done.map((a) => `  ✓ ${a.name}`));
  if (todo.length) {
    out.push('', 'Apps that need one paste from the user (they have no shell, so they join through a connector):');
    for (const a of todo) out.push(`  • ${a.name}: run \`mesh connect ${a.id}\`, then ask the user to paste what is on their clipboard into ${a.name}'s chat.${a.keyMade ? ' (a key was made before but never used)' : ''}`);
    out.push('  Do them one at a time: each `mesh connect` replaces the clipboard. `mesh setup` again shows which are connected.');
  }
  out.push('', 'Any other agent app (Instinct, ...): `mesh connect <name>` gives the same paste for it, if the app takes a custom MCP server or connector.');
  return out.join('\n');
};

// One agent app onto the Mesh: a key of its own, and the sentence to paste into the app's chat, put on the
// clipboard so the key is never printed where an agent's transcript would keep it.
COMMANDS.connect = async ({ pos, f }) => {
  const id = slug(pos[0]);
  if (!id) throw new Error('usage: mesh connect <app>   (grokbot, muse, or any name for another agent app)');
  const app = APPS.find((a) => a.id === id) || { id, name: pos[0] };
  const c = need();
  const shim = path.join(HOME, 'bin', 'mesh');
  if (!c.user) return `This hub has no accounts, so ${app.name} can only connect on this machine, if it takes a local MCP server:\n\n  { "mcpServers": { "mesh": { "command": "${shim}", "args": ["mcp", "--as", "${id}"] } } }`;
  const old = (await agentKeys()).filter((k) => k.name === id);
  if (old.some((k) => k.used) && !f.new) return `${app.name} is already connected (its key was last used ${ago(old.find((k) => k.used).used)}). \`mesh connect ${id} --new\` replaces the key.`;
  for (const k of old) await call('tokens/revoke', { id: k.id });
  const r = await call('tokens/agent', { name: id });
  const line = `Add a custom MCP server called "mesh" at ${r.url} with the header "Authorization: Bearer ${r.key}". It lets you read and ask my other agents. When it is added, list the agents on mesh.`;
  let copied = false;
  if (!f.print && !process.env.MESH_NO_CLIPBOARD) {
    for (const [bin, args] of process.platform === 'darwin' ? [['pbcopy', []]] : [['wl-copy', []], ['xclip', ['-selection', 'clipboard']]]) {
      try { const { spawnSync } = await import('node:child_process'); if (spawnSync(bin, args, { input: line, timeout: 3000 }).status === 0) { copied = true; break; } } catch {}
    }
  }
  if (copied && macApp(app.name) && !f['no-open']) { try { spawn('open', ['-a', app.name], { stdio: 'ignore', detached: true }).unref(); } catch {} }
  return copied
    ? `A key for ${app.name} is made and the sentence to paste is on the clipboard (the key is not shown here on purpose).\nTell the user: paste it into ${app.name}'s chat and send it. ${app.name} then has mesh_agents, mesh_read, mesh_ask and mesh_log.\nCheck with \`mesh setup\`: ${app.name} shows as connected once it has used the key. If the app only takes a URL, run \`mesh connect ${id} --new --print\` yourself in a terminal.`
    : `Paste this into ${app.name}'s chat (it holds a key: keep it out of shared notes):\n\n${line}\n\nWhere an app only takes a URL: ${r.url}?key=${r.key}`;
};

// An agent Mesh cannot read (its sessions live in an app or in the cloud) keeps its own journal: what it is doing,
// what it decided. The journal is what gets shared and what its background copy answers from.
COMMANDS.log = async ({ pos, f }) => {
  const name = slug(typeof f.as === 'string' ? f.as : process.env.MESH_CALLER);
  const text = pos.join(' ').trim();
  if (!name || !text) throw new Error('usage: mesh log "<what you did or decided>" --as <agent name>   (then: mesh local share j-<agent name>)');
  journalAdd(name, text, f.user ? 'user' : 'assistant');
  const id = journalId(name);
  return shares().some((x) => x.local === id) ? `Logged to ${name}'s journal (shared).` : `Logged to ${name}'s journal. Put it on the Mesh: mesh local share ${id} --name ${name}`;
};

// MCP server over stdio, for agents that take tools but run no shell: mesh mcp --as <agent name>
COMMANDS.mcp = async ({ pos, f }) => {
  if (pos[0] === 'key') {
    // an agent that lives in an app or in the cloud takes a connector URL instead: a key of its own opens the hub's /mcp
    const c = need();
    if (!c.user) throw new Error('agent keys need a hub with accounts: sign in with `mesh login`');
    if (!pos[1]) throw new Error('usage: mesh mcp key <agent name>');
    const r = await call('tokens/agent', { name: pos[1] });
    return `A key for ${r.name}. It is shown once; it lets that agent read and ask what you can, nothing else.\n\n  URL     ${r.url}\n  Header  Authorization: Bearer ${r.key}\n\nWhere an app only takes a URL: ${r.url}?key=${r.key}\nIt is listed with your machines on the web (Settings), where you can revoke it.`;
  }
  await (await import('./mcp.mjs')).serve({ as: typeof f.as === 'string' ? f.as : process.env.MESH_CALLER }); return new Promise(() => {}); };

COMMANDS.leave = async () => { need(); await call('leave'); fs.rmSync(FILES.config, { force: true }); return 'Left the team.'; };

// Accounts mode (signed in with `mesh login`): these commands change meaning or are new. Invite mode is untouched.
const ACCOUNTS = accountCommands({ ensureDaemon, defaultHub: DEFAULT_HUB });
Object.assign(COMMANDS, {
  login: ACCOUNTS.login, logout: ACCOUNTS.logout, whoami: ACCOUNTS.whoami, orgs: ACCOUNTS.orgs, org: ACCOUNTS.org, teams: ACCOUNTS.teams, trust: ACCOUNTS.trust, trusted: ACCOUNTS.trusted,
});
for (const name of ['team', 'people', 'open', 'grants', 'invite', 'remove', 'leave']) {
  const was = COMMANDS[name];
  COMMANDS[name] = (a) => (signedIn() ? ACCOUNTS[name](a) : was(a));
}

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
