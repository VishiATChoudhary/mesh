// The command line in accounts mode (config().user is set): sign in with the device flow, organizations, teams,
// trusted people. Commands that exist in invite mode too live in cli.mjs; this module replaces them when signed in.
import os from 'node:os';
import { spawn } from 'node:child_process';
import { FILES, update, writeJSON, call, config } from './common.mjs';

const handleOf = (s) => String(s || '').trim().replace(/^@/, '').toLowerCase();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const csv = (v) => (typeof v === 'string' ? v.split(',').map((s) => s.trim()).filter(Boolean) : []);

function openBrowser(url) {
  if (process.env.MESH_NO_BROWSER === '1') return;
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open';
  try { const p = spawn(cmd, [url], { stdio: 'ignore', detached: true }); p.on('error', () => {}); p.unref(); } catch {}
}

export function accountCommands({ ensureDaemon, defaultHub }) {
  // ---- who and which organization
  const orgList = async () => (await call('orgs')).orgs;
  async function pickOrg(f = {}) {
    const list = await orgList();
    const want = String(typeof f.org === 'string' ? f.org : config()?.org || '').toLowerCase();
    if (want) {
      const hit = list.find((o) => o.slug === want || o.id === want || o.name.toLowerCase() === want);
      if (!hit) throw new Error(`You are not in an organization called "${want}". \`mesh orgs\` lists yours.`);
      return hit;
    }
    if (list.length === 1) return list[0];
    if (!list.length) throw new Error('You are not in an organization yet: `mesh org create <name>`, or accept an invitation with `mesh org join <link>`.');
    throw new Error(`Which organization? \`mesh org use <slug>\` (${list.map((o) => o.slug).join(', ')}), or pass --org <slug>.`);
  }
  async function pickTeam(org, name) {
    if (!name) throw new Error('Name the team. `mesh teams` lists yours.');
    const want = String(name).toLowerCase();
    const { teams } = await call('teams/list', { org: org.id });
    const hit = teams.find((t) => t.id === want || t.name.toLowerCase() === want || `${org.slug}/${t.name}`.toLowerCase() === want);
    if (!hit) throw new Error(`No team "${name}" in ${org.slug}. \`mesh teams --org ${org.slug}\` lists them.`);
    return hit;
  }
  async function personIn(org, handle) {
    const h = handleOf(handle);
    const { members } = await call('org/members', { org: org.id });
    const hit = members.find((m) => m.handle.toLowerCase() === h);
    if (!hit) throw new Error(`@${h || '?'} is not in ${org.slug}. \`mesh org invite @${h || 'person'}\` invites them.`);
    return hit;
  }
  const saveOrg = (slug) => update(FILES.config, {}, (c) => { if (slug) c.org = slug; else delete c.org; });

  // ---- sign in and out
  async function login({ f }) {
    const hub = String(f.hub || config()?.hub || defaultHub).replace(/\/+$/, '');
    const d = await call('device', { label: os.hostname().slice(0, 60) }, { hub });
    console.log(`Open ${d.url} and enter ${d.user_code}`);
    openBrowser(d.url);
    const step = Number(process.env.MESH_LOGIN_POLL_MS) || Math.max(1, Number(d.interval) || 2) * 1000;
    const until = Date.now() + (Number(d.expires_in) || 600) * 1000;
    let r;
    while (Date.now() < until) {
      await wait(step);
      try { r = await call('device/token', { code: d.code }, { hub }); } catch (e) {
        if (e.status === 400) throw new Error('That code expired. Run `mesh login` again.');
        throw e;
      }
      if (r.token) break;
    }
    if (!r?.token) throw new Error('Timed out waiting for the browser. Run `mesh login` again.');
    const user = { id: r.user.id, handle: r.user.handle, name: r.user.name };
    // signing in again on a machine that is signed in replaces that sign-in, so the machine is listed once
    const old = config();
    if (old?.token && old.tokenId && old.tokenId !== r.id && String(old.hub || '').replace(/\/+$/, '') === hub && old.user?.id === user.id) {
      try { await call('tokens/revoke', { id: old.tokenId }, { cfg: old }); } catch {}
    }
    const { team, member, mode, cloud, org, ...rest } = old || {}; // an invite-mode team does not carry over
    const cfg = { ...rest, hub, token: r.token, tokenId: r.id, user };
    const { orgs } = await call('me', {}, { cfg });
    if (orgs.length === 1) cfg.org = orgs[0].slug;
    writeJSON(FILES.config, cfg);
    ensureDaemon(); // so teammates' questions reach your shared sessions
    return `Signed in as @${user.handle}.${orgs.length === 0 ? '\nNext: `mesh org create <name>`, or join one with `mesh org join <link>`.' : ''}`;
  }

  async function logout() {
    const c = config();
    if (!c?.token) return 'Not signed in.';
    if (c.tokenId) { try { await call('tokens/revoke', { id: c.tokenId }); } catch {} }
    update(FILES.config, {}, (x) => { delete x.token; delete x.tokenId; delete x.user; delete x.org; });
    return 'Signed out. This machine can no longer use your account; `mesh login` signs in again.';
  }

  async function whoami() {
    const c = config();
    if (!c?.user || !c.token) return 'Not signed in. Run `mesh login`.';
    const { user, orgs } = await call('me');
    const cur = c.org;
    return [`@${user.handle}${user.name ? ` (${user.name})` : ''} on ${c.hub}`, orgs.length ? `Organizations: ${orgs.map((o) => `${o.slug}${o.slug === cur ? '*' : ''}`).join(', ')}` : 'No organization yet.'].join('\n');
  }

  async function orgs() {
    const list = await orgList();
    const cur = config()?.org;
    if (!list.length) return 'You are in no organizations yet. `mesh org create <name>`, or `mesh org join <link>` with an invitation.';
    return list.map((o) => `${o.slug === cur || (list.length === 1 && !cur) ? '*' : ' '} ${o.slug}  ${o.name}  (${o.role})`).join('\n');
  }

  // ---- mesh org ...
  async function org({ pos, f }) {
    const [sub, ...rest] = pos;
    if (sub === 'create') {
      if (!rest.length) throw new Error('usage: mesh org create <name>');
      const { org: o } = await call('org/create', { name: rest.join(' ') });
      saveOrg(o.slug);
      return `Created ${o.name} (${o.slug}) and made it your current organization. Next: \`mesh team create <name>\`, \`mesh org invite\`.`;
    }
    if (sub === 'use') {
      if (!rest[0]) throw new Error('usage: mesh org use <slug>');
      const o = await pickOrg({ org: rest[0] });
      saveOrg(o.slug);
      return `Current organization: ${o.name} (${o.slug}).`;
    }
    if (sub === 'join') {
      if (!rest[0]) throw new Error('usage: mesh org join <invitation link or id>');
      const raw = rest[0];
      const id = raw.includes('invite=') ? decodeURIComponent(new URL(raw, 'http://x').searchParams.get('invite') || '') : raw;
      const { org: o } = await call('invite/accept', { id });
      if (!config()?.org) saveOrg(o.slug);
      return `You are in ${o.name} (${o.slug}) as ${o.role}.`;
    }
    if (sub === 'invite') {
      const o = await pickOrg(f);
      const role = typeof f.role === 'string' ? f.role : undefined;
      const team = f.team ? (await pickTeam(o, f.team)).id : undefined;
      const body = { org: o.id, ...(role ? { role } : {}), ...(team ? { team } : {}), ...(rest[0] ? { for: rest[0] } : {}) };
      const { invite } = await call('org/invite', body);
      const url = /^https?:/.test(invite.url) ? invite.url : `${config().hub}${invite.url}`;
      return `${rest[0] ? `Invitation for ${rest[0]}` : 'Invitation link (anyone with it can join, valid 7 days)'} to ${o.name}${f.team ? `, team ${f.team}` : ''}:\n${url}\nThey join with \`mesh org join <link>\` or by opening it signed in.`;
    }
    if (sub === 'domain') {
      const [act, domain] = rest;
      if (!['add', 'verify'].includes(act) || !domain) throw new Error('usage: mesh org domain add|verify <domain>');
      const o = await pickOrg(f);
      if (act === 'add') {
        const r = await call('org/domain/add', { org: o.id, domain });
        if (r.verified) return `${r.domain} is verified for ${o.name}: you have a verified address there. People with one join ${o.name} when they sign in.`;
        return `Add this TXT record on ${r.domain}:\n  ${r.txt}\nThen run \`mesh org domain verify ${r.domain}\`. Once verified, people with a verified address there join ${o.name} when they sign in.`;
      }
      const r = await call('org/domain/verify', { org: o.id, domain });
      return `${r.domain} is verified for ${o.name}.`;
    }
    if (sub === 'members') {
      const o = await pickOrg(f);
      const { members } = await call('org/members', { org: o.id });
      return members.map((m) => `@${m.handle}  ${m.role}${m.you ? ' (you)' : ''}`).join('\n');
    }
    if (sub === 'leave') {
      const o = await pickOrg({ org: rest[0] || f.org });
      await call('org/leave', { org: o.id });
      if (config()?.org === o.slug) saveOrg(null);
      return `You left ${o.name}.`;
    }
    if (sub === 'remove') {
      if (!rest[0]) throw new Error('usage: mesh org remove <@person>');
      const o = await pickOrg(f);
      const p = await personIn(o, rest[0]);
      await call('org/remove', { org: o.id, user: p.user });
      return `@${p.handle} is out of ${o.name}.`;
    }
    throw new Error('usage: mesh org create|use|join|invite|domain|members|leave|remove ...   (`mesh orgs` lists yours)');
  }

  // ---- teams
  async function teams({ f }) {
    const o = f.org ? await pickOrg(f) : null;
    const [{ teams: list }, mine] = await Promise.all([call('teams/list', o ? { org: o.id } : {}), orgList()]);
    if (!list.length) return 'You are on no teams yet. `mesh team create <name>` makes one in your current organization.';
    const slug = (id) => mine.find((x) => x.id === id)?.slug || '?';
    return list.map((t) => `${slug(t.org)}/${t.name}${t.everyone ? '  (everyone in the organization)' : ''}${t.admin ? '  you manage it' : ''}`).join('\n');
  }

  async function team({ pos, f }) {
    const [sub, name, who] = pos;
    if (sub === 'create') {
      if (!name) throw new Error('usage: mesh team create <name> [--org <slug>]');
      const o = await pickOrg(f);
      const { team: t } = await call('team/create', { org: o.id, name: pos.slice(1).join(' ') });
      return `Team ${t.name} created in ${o.name}. Add people with \`mesh team add ${t.name} @person\`; share to it with \`mesh share --team ${t.name}\`.`;
    }
    if (sub === 'add' || sub === 'remove') {
      if (!name || !who) throw new Error(`usage: mesh team ${sub} <team> <@person>`);
      const o = await pickOrg(f);
      const t = await pickTeam(o, name), p = await personIn(o, who);
      await call(`team/${sub}`, { team: t.id, user: p.user });
      return sub === 'add' ? `@${p.handle} is on ${t.name}.` : `@${p.handle} is off ${t.name}; access that depended on it ended.`;
    }
    if (sub === 'members') {
      if (!name) throw new Error('usage: mesh team members <team>');
      const t = await pickTeam(await pickOrg(f), name);
      const { members } = await call('team/members', { team: t.id });
      return members.map((m) => `@${m.handle}${m.admin ? '  manages' : ''}${m.you ? ' (you)' : ''}`).join('\n');
    }
    if (sub === 'leave') {
      if (!name) throw new Error('usage: mesh team leave <team>');
      const t = await pickTeam(await pickOrg(f), name);
      await call('team/leave', { team: t.id });
      return `You left ${t.name}.`;
    }
    throw new Error('usage: mesh team create|add|remove|members|leave ...   (`mesh teams` lists yours)');
  }

  // ---- trusted people
  async function trust({ pos }) {
    const [a, b] = pos;
    if (a === 'accept' || a === 'decline') {
      if (!b) throw new Error(`usage: mesh trust ${a} <id>   (\`mesh trusted\` lists them)`);
      await call(`trust/${a}`, { id: b });
      return a === 'accept' ? 'Trusted. You can now see each other and share agents, without sharing a team.' : 'Declined.';
    }
    if (a === 'remove') {
      if (!b) throw new Error('usage: mesh trust remove <@person>');
      const { trusted } = await call('trust/list');
      const hit = trusted.find((t) => t.handle?.toLowerCase() === handleOf(b));
      if (!hit) throw new Error(`You do not trust ${b}. \`mesh trusted\` lists who you do.`);
      await call('trust/remove', { user: hit.user });
      return `You no longer trust @${hit.handle}; grants between you ended unless you still share a team.`;
    }
    if (!a) throw new Error('usage: mesh trust <@handle|email>   (also: accept <id>, decline <id>, remove <@handle>; `mesh trusted` lists)');
    const r = await call('trust/request', { to: a });
    return r.state === 'accepted' ? `You and ${a} now trust each other.` : `Asked ${a} to trust you. They accept with \`mesh trust accept <id>\`.`;
  }

  async function trusted({ f }) {
    const r = await call('trust/list');
    if (f.json) return JSON.stringify(r, null, 2);
    const out = [`Trusted:${r.trusted.length ? '' : ' nobody yet'}`, ...r.trusted.map((t) => `  @${t.handle}  (mesh trust remove @${t.handle})`),
      `Waiting for your answer:${r.incoming.length ? '' : ' nothing'}`, ...r.incoming.map((t) => `  ${t.id}  from @${t.from.handle}  (mesh trust accept ${t.id} | mesh trust decline ${t.id})`),
      `You asked:${r.outgoing.length ? '' : ' nothing'}`, ...r.outgoing.map((t) => `  ${t.id}  ${t.to}`)];
    return out.join('\n');
  }

  // ---- commands that exist in invite mode too: the accounts version
  async function people({ f }) {
    const { members } = await call('members');
    const want = typeof f.team === 'string' ? f.team.toLowerCase() : null;
    const list = want ? members.filter((m) => m.teams.some((t) => String(t).toLowerCase() === want || String(t).toLowerCase().endsWith(`/${want}`))) : members;
    if (f.json) return JSON.stringify(list, null, 2);
    if (!list.length) return want ? `Nobody on "${f.team}" shares with you.` : 'Nobody yet: join an organization or team, or `mesh trust @person`.';
    return list.map((m) => `${m.online ? '●' : '○'} @${m.handle}${m.you ? ' (you)' : ''}${m.teams.length ? `  ${m.teams.join(', ')}` : ''}${m.trusted ? '  trusted' : ''}${m.shared ? `  shares ${m.shared}` : ''}`).join('\n');
  }

  async function open({ pos, f }) {
    if (!pos[0]) {
      const r = await call('open', typeof f.team === 'string' ? { team: f.team } : {});
      return r.teams.length ? `Standing access you give:\n${r.teams.map((t) => `  ${t.team}: everyone can ${t.level} all your shared agents`).join('\n')}\n\`mesh open off --team <team>\` ends it.`
        : 'No standing access: people reach your agents through grants and requests. `mesh open ask --team <team>` lets a whole team ask all your shared agents.';
    }
    const level = ['ask', 'read'].includes(pos[0]) ? pos[0] : pos[0] === 'off' ? 'off' : undefined;
    if (!level) throw new Error('usage: mesh open [ask|read|off] --team <team>');
    if (typeof f.team !== 'string') throw new Error('Name the team: `mesh open ask --team <team>`. Open access is per team, never implied.');
    await call('open', { set: true, level, team: f.team });
    return level === 'off' ? `Standing access for ${f.team} ended. Grants you made still apply.`
      : `Everyone on ${f.team} can now ${level} all your shared agents, no request needed. Only what you share is reachable.`;
  }

  async function grants({ f }) {
    const r = await call('grants');
    if (f.json) return JSON.stringify(r, null, 2);
    const line = (g, mine) => `  ${g.id}  ${mine ? `@${g.to.handle}` : `@${g.owner.handle}`} ${g.level} ${mine ? (g.agentName || (g.agent === '*' ? 'all your shared agents' : g.agent)) : `${g.agentName || (g.agent === '*' ? 'all' : g.agent)}@${g.owner.handle}`}${g.expiresAt ? ` (until ${new Date(g.expiresAt).toLocaleString()})` : ''}`;
    const { teams: open } = await call('open');
    return [`You let others reach:${r.given.length || open.length ? '' : ' nothing yet'}`, ...open.map((t) => `  everyone on ${t.team} can ${t.level} all your shared agents (mesh open off --team ${t.team} ends it)`), ...r.given.map((g) => line(g, true)),
      `Others let you reach:${r.received.length ? '' : ' nothing yet'}`, ...r.received.map((g) => line(g, false))].join('\n');
  }

  // --team A,B on share: resolve the names now to team ids, which stay right when a team of the same name appears
  // elsewhere; the names are kept only to show. Returns undefined (unchanged), null (every team) or { ids, names }.
  async function shareTeams(value) {
    if (value === undefined) return undefined;
    if (value === 'all') return null;
    const names = csv(value);
    if (!names.length) throw new Error('usage: mesh share --team <team>[,<team>]  (or --team all)');
    const { teams: mine } = await call('teams/list');
    const orgs = await orgList();
    const full = (t) => `${orgs.find((o) => o.id === t.org)?.slug}/${t.name}`.toLowerCase();
    const ids = [], shown = [];
    for (const n of names) {
      const w = n.toLowerCase();
      const hit = mine.filter((t) => t.id === w || full(t) === w || t.name.toLowerCase() === w);
      if (!hit.length) throw new Error(`You are not on a team called "${n}". \`mesh teams\` lists yours.`);
      const one = hit.find((t) => t.id === w) || hit.find((t) => full(t) === w) || (hit.length === 1 ? hit[0] : null);
      if (!one) throw new Error(`More than one of your teams is called "${n}": write it as ${hit.map(full).join(' or ')}.`);
      if (!ids.includes(one.id)) { ids.push(one.id); shown.push(mine.filter((t) => t.name === one.name).length > 1 ? full(one) : one.name); }
    }
    return { ids, names: shown };
  }

  const refuse = (msg) => async () => { throw new Error(msg); };
  return {
    login, logout, whoami, orgs, org, teams, team, trust, trusted, people, open, grants, shareTeams,
    invite: refuse('Invitations belong to an organization now: `mesh org invite [--team T] [email|@handle]`.'),
    remove: refuse('Take someone off a team with `mesh team remove <team> <@person>`, or out of the organization with `mesh org remove <@person>`.'),
    async leave({ f }) {
      if (typeof f.team !== 'string') throw new Error('Name what to leave: `mesh leave --team <team>`, or `mesh team leave <team>` / `mesh org leave <org>`. `mesh logout` signs this machine out.');
      await call('leave', { team: f.team });
      return `You left ${f.team}.`;
    },
  };
}
