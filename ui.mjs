// The Mesh console: the only place a person acts on the Mesh. It manages access and shows what left the
// machine; it never chats. Served on 127.0.0.1 only; changes need a header a cross-site form cannot send.
import http from 'node:http';
import { config, shares, call, update, FILES } from './common.mjs';

const json = (res, code, v) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(v)); };
const body = (req) => new Promise((resolve) => { let d = ''; req.on('data', (c) => { d += c; if (d.length > 1e5) req.destroy(); }); req.on('end', () => { try { resolve(JSON.parse(d || '{}')); } catch { resolve({}); } }); });
const soft = async (fn, fallback) => { try { return await fn(); } catch (e) { return { ...fallback, error: e.message }; } };

async function state() {
  const { daemonPid } = await import('./cli.mjs');
  const { activity } = await import('./daemon.mjs');
  const c = config();
  const on = !!c?.token, accounts = on && !!c.user;
  const [grants, people, reach, requests, open, openTeams] = await Promise.all([
    on ? soft(() => call('grants'), { given: [], received: [] }) : { given: [], received: [] },
    on ? soft(() => call('members'), { members: [] }) : { members: [] },
    on ? soft(() => call('agents'), { agents: [] }) : { agents: [] },
    on ? soft(() => call('requests'), { incoming: [], outgoing: [] }) : { incoming: [], outgoing: [] },
    on && !accounts ? soft(() => call('open'), { level: null }) : { level: null },
    accounts ? openByTeam() : [],
  ]);
  return {
    me: on ? { handle: c.user?.handle || c.member?.name, hub: c.hub, team: c.team?.name, accounts, admin: !!(people.members || []).find((m) => m.you)?.admin, autoApprove: !!c.autoApprove } : null,
    worker: daemonPid(),
    shares: shares().map((s) => ({ name: s.name, local: s.local, kind: s.kind, project: s.project, summary: s.summary, pending: !!s.pending, budget: s.budget || null, model: s.model || null })),
    grants, people: people.members || [], peopleError: people.error, reach: (reach.agents || []).filter((a) => a.level !== 'owner'), reachError: reach.error,
    activity: activity(100), requests, open: open.level || null, openTeams,
  };
}

// accounts mode: standing access is set per team, never for everyone at once; one call per team gives its level
async function openByTeam() {
  try {
    const [{ teams }, { orgs }] = await Promise.all([call('teams/list'), call('orgs')]);
    const orgName = new Map(orgs.map((o) => [o.id, o.name]));
    return await Promise.all(teams.map(async (t) => ({ id: t.id, name: t.name, org: orgName.get(t.org) || '', level: (await call('open', { team: t.id })).level || null })));
  } catch { return []; }
}

const ACTIONS = {
  approve: (b, C) => C.approve({ pos: [b.name], f: {} }),
  unshare: (b, C) => C.unshare({ pos: [b.name], f: {} }),
  grant: (b, C) => C.grant({ pos: b.agent === '*' ? [b.to] : [b.agent, b.to], f: { all: b.agent === '*', level: b.level, ...(b.hours ? { hours: b.hours } : {}) } }),
  revoke: (b, C) => C.revoke({ pos: [b.id], f: {} }),
  off: (b, C) => C.off({ pos: [], f: {} }),
  budget: (b) => { update(FILES.shares, [], (l) => { const s = l.find((x) => x.name === b.name); if (s) { if (Number(b.budget) > 0) s.budget = Math.floor(Number(b.budget)); else delete s.budget; } }); return 'Saved.'; },
  // granting a request from here is the owner's own decision, so an agent waiting for approval goes on the Mesh too
  accept: async (b, C) => {
    const s = shares().find((x) => x.name === b.agent);
    if (s?.pending) await C.approve({ pos: [s.name], f: {} });
    return C.accept({ pos: b.agent === '*' ? [b.id] : [b.id, b.agent], f: { all: b.agent === '*', level: b.level } });
  },
  decline: (b, C) => C.decline({ pos: [b.id], f: {} }),
  open: (b, C) => C.open({ pos: [b.level || 'off'], f: b.team ? { team: String(b.team) } : {} }),
  invite: async (b, C) => C.invite({ pos: [], f: {} }),
  remove: (b, C) => C.remove({ pos: [b.name], f: {} }),
  autoApprove: (b) => { update(FILES.config, {}, (c) => { if (b.on) c.autoApprove = true; else delete c.autoApprove; }); return 'Saved.'; },
};

export function serve(port = 4790) {
  const server = http.createServer(async (req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    try {
      if (req.method === 'GET' && p === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'" }); return res.end(PAGE); }
      if (req.method === 'GET' && p === '/api/state') return json(res, 200, await state());
      const act = p.startsWith('/api/') && ACTIONS[p.slice(5)];
      if (req.method === 'POST' && act) {
        if (req.headers['x-mesh-ui'] !== '1') return json(res, 403, { error: 'refused' });
        const { COMMANDS } = await import('./cli.mjs');
        return json(res, 200, { message: await act(await body(req), COMMANDS) });
      }
      json(res, 404, { error: 'not found' });
    } catch (e) { json(res, 400, { error: e.message }); }
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Mesh console</title>
<style>
:root{--paper:oklch(99.4% .001 286);--side:oklch(98.5% .001 286);--panel:oklch(97.6% .002 286);--hover:oklch(96.2% .003 286);--ink:oklch(21% .006 286);--sec:oklch(40% .012 286);--muted:oklch(55.2% .014 286);--border:oklch(92% .004 286);--strong:oklch(84% .006 286);--accent:oklch(61% .2 37);--accent-text:oklch(49% .17 37);--accent-soft:oklch(95% .025 50);--ok:oklch(44% .09 153);--ok-soft:oklch(95% .015 153);--err:oklch(46% .17 26);--err-soft:oklch(96% .018 26);--btn:oklch(27% .008 65);--btn-ink:oklch(99% .002 85);--mono:'Fragment Mono',ui-monospace,SFMono-Regular,Menlo,monospace}
@media (prefers-color-scheme:dark){:root{--paper:oklch(14.2% 0 0);--side:oklch(16.6% 0 0);--panel:oklch(19.5% 0 0);--hover:oklch(22.5% 0 0);--ink:oklch(95% 0 0);--sec:oklch(78% 0 0);--muted:oklch(62% 0 0);--border:oklch(26% 0 0);--strong:oklch(34% 0 0);--accent-soft:oklch(26% .04 45);--accent-text:oklch(75% .14 45);--ok-soft:oklch(25% .03 153);--ok:oklch(75% .1 153);--err-soft:oklch(26% .04 26);--err:oklch(72% .14 26);--btn:oklch(92% 0 0);--btn-ink:oklch(15% 0 0)}}
*{box-sizing:border-box}body{margin:0;font:13px/1.5 'Geist',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:var(--ink);background:var(--paper);display:grid;grid-template-columns:232px 1fr;min-height:100vh}
nav{background:var(--side);border-right:1px solid var(--border);padding:20px 12px;display:flex;flex-direction:column;gap:2px}
.brand{font-weight:600;font-size:14px;padding:0 10px 4px;display:flex;gap:8px;align-items:center}.dot{width:8px;height:8px;border-radius:50%;background:var(--accent)}
.who{color:var(--muted);font-size:12px;padding:0 10px 18px}
nav button{all:unset;cursor:pointer;padding:7px 10px;border-radius:8px;color:var(--sec);display:flex;justify-content:space-between}nav button:hover{background:var(--hover)}nav button[aria-current]{background:var(--panel);color:var(--ink);font-weight:500}
.count{font-size:11px;color:var(--muted)}.grow{flex:1}
.kill{all:unset;cursor:pointer;margin:0 4px;padding:8px 10px;border-radius:8px;border:1px solid var(--strong);color:var(--err);text-align:center;font-weight:500}.kill:hover{background:var(--err-soft)}
main{padding:32px 40px;max-width:980px}h1{font-size:20px;font-weight:600;margin:0 0 4px}.lede{color:var(--sec);margin:0 0 24px;max-width:640px}
.card{border:1px solid var(--border);border-radius:12px;padding:14px 16px;margin-bottom:10px;background:var(--paper)}
.row{display:flex;gap:12px;align-items:center;flex-wrap:wrap}.name{font-weight:600}.meta{color:var(--muted);font-size:12px}.sum{color:var(--sec);margin-top:4px}
.pill{font-size:11px;padding:2px 8px;border-radius:999px;background:var(--panel);color:var(--sec)}.pill.ask{background:var(--accent-soft);color:var(--accent-text)}.pill.wait{background:var(--accent-soft);color:var(--accent-text)}.pill.on{background:var(--ok-soft);color:var(--ok)}
button.b{all:unset;cursor:pointer;padding:5px 11px;border-radius:8px;font-weight:500;font-size:12px;border:1px solid var(--strong)}button.b:hover{background:var(--hover)}button.p{background:var(--btn);color:var(--btn-ink);border-color:var(--btn)}button.p:hover{opacity:.9;background:var(--btn)}
input,select{font:inherit;color:inherit;background:var(--paper);border:1px solid var(--strong);border-radius:8px;padding:5px 8px}input[type=number]{width:70px}
table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:9px 8px;border-bottom:1px solid var(--border);vertical-align:top}th{font-weight:500;color:var(--muted);font-size:12px}
.qa{font-family:var(--mono);font-size:12px;white-space:pre-wrap;color:var(--sec)}.empty{color:var(--muted);padding:28px;text-align:center;border:1px dashed var(--strong);border-radius:12px}
.toast{position:fixed;bottom:20px;right:20px;background:var(--btn);color:var(--btn-ink);padding:10px 14px;border-radius:10px;max-width:420px;opacity:0;transition:opacity .2s}.toast.show{opacity:1}
h2{font-size:14px;margin:28px 0 10px;font-weight:600}.err{color:var(--err)}
</style></head><body>
<nav><div class="brand"><span class="dot"></span>Mesh</div><div class="who" id="who">…</div>
<button data-tab="agents">My agents <span class="count" id="c-agents"></span></button>
<button data-tab="requests">Requests <span class="count" id="c-requests"></span></button>
<button data-tab="access">Access <span class="count" id="c-access"></span></button>
<button data-tab="activity">Activity <span class="count" id="c-activity"></span></button>
<button data-tab="people">Team <span class="count" id="c-people"></span></button>
<div class="grow"></div><button class="kill" id="kill" title="Unshare every agent and stop the background worker">Take all agents off</button></nav>
<main id="main"></main><div class="toast" id="toast"></div>
<script>
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let S = null, tab = location.hash.slice(1) || 'agents';
const toast = (m) => { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 4200); };
async function act(name, payload) {
  const r = await fetch('/api/' + name, { method: 'POST', headers: { 'content-type': 'application/json', 'x-mesh-ui': '1' }, body: JSON.stringify(payload || {}) });
  const o = await r.json(); await load();
  if (name === 'invite' && o.message) { const p = $('#invite-out'); if (p) { p.hidden = false; p.textContent = o.message; } return; }
  toast(o.message || o.error || 'Done');
}
async function load() { S = await (await fetch('/api/state')).json(); render(); }
const ago = (t) => { const s = (Date.now() - t) / 1000; return s < 60 ? 'just now' : s < 3600 ? Math.round(s / 60) + ' min ago' : s < 86400 ? Math.round(s / 3600) + ' h ago' : new Date(t).toLocaleDateString(); };
const grantsFor = (a) => (S.grants.given || []).filter((g) => g.agent === a.local || g.agent === '*');
function agents() {
  const live = S.shares.filter((s) => !s.pending), wait = S.shares.filter((s) => s.pending);
  return '<h1>My agents</h1><p class="lede">Sessions on the Mesh. A background copy of each answers the people you grant; the session itself is never interrupted. Share a session by telling its agent "share this session"; it shows up here for your approval.</p>'
    + (wait.length ? '<h2>Waiting for your approval</h2>' + wait.map((s) => '<div class="card row"><div class="grow"><span class="name">' + esc(s.name) + '</span> <span class="pill wait">wants to join</span><div class="meta">' + esc(s.kind) + ' · ' + esc(s.project) + '</div></div><button class="b p" data-act="approve" data-name="' + esc(s.name) + '">Approve</button><button class="b" data-act="unshare" data-name="' + esc(s.name) + '">Decline</button></div>').join('') : '')
    + (live.length ? live.map((s) => { const g = grantsFor(s); return '<div class="card"><div class="row"><div class="grow"><span class="name">' + esc(s.name) + '@' + esc(S.me.handle) + '</span> <span class="pill on">on the Mesh</span><div class="meta">' + esc(s.kind) + ' · ' + esc(s.project) + (s.model ? ' · shadow on ' + esc(s.model) : '') + '</div>' + (s.summary ? '<div class="sum">' + esc(s.summary) + '</div>' : '') + '</div>'
      + '<label class="meta">answers/day <input type="number" min="0" value="' + (s.budget || '') + '" placeholder="∞" data-budget="' + esc(s.name) + '"></label><button class="b" data-act="unshare" data-name="' + esc(s.name) + '">Unshare</button></div>'
      + '<div class="meta" style="margin-top:8px">' + (g.length ? 'Reachable by ' + g.map((x) => '@' + esc(x.to.handle) + ' (' + x.level + ')').join(', ') : 'Nobody can reach it yet. Grant access under Access.') + '</div></div>'; }).join('') : (wait.length ? '' : '<div class="empty">No agent is on the Mesh. In any Claude Code or Codex session, say "share this session with the team".</div>'))
    + '<h2>Settings</h2><label class="row"><input type="checkbox" id="auto" ' + (S.me?.autoApprove ? 'checked' : '') + '> Let my agents put themselves on the Mesh without asking</label>';
}
function requests() {
  const inc = S.requests.incoming || [], out = S.requests.outgoing || [];
  const open = inc.filter((r) => r.status === 'pending'), done = inc.filter((r) => r.status !== 'pending');
  const opts = (r) => '<option value="*">all my shared agents</option>' + S.shares.map((s) => '<option value="' + esc(s.name) + '"' + (s.name === r.agentName ? ' selected' : '') + '>' + esc(s.name) + (s.pending ? ' (not on the Mesh yet)' : '') + '</option>').join('');
  return '<h1>Requests</h1><p class="lede">Teammates ask for context here instead of messaging you. Pick which agent answers: its background copy gets their question right away, and your session is never interrupted.</p>'
    + (open.length ? open.map((r) => '<div class="card"><div class="row"><div class="grow"><span class="name">@' + esc(r.from.handle) + '</span> <span class="meta">' + ago(r.createdAt) + '</span> <span class="pill ' + r.level + '">wants to ' + r.level + '</span>' + (r.agentName ? ' <span class="pill">' + esc(r.agentName) + '</span>' : '') + '<div class="sum">' + esc(r.about) + '</div></div></div>'
      + '<div class="row" style="margin-top:10px"><select id="r-agent-' + esc(r.id) + '">' + opts(r) + '</select><select id="r-level-' + esc(r.id) + '"><option value="ask"' + (r.level === 'ask' ? ' selected' : '') + '>ask</option><option value="read"' + (r.level === 'read' ? ' selected' : '') + '>read</option></select>'
      + '<button class="b p" data-req="' + esc(r.id) + '">Grant</button><button class="b" data-act="decline" data-id="' + esc(r.id) + '">Decline</button></div></div>').join('')
      : '<div class="empty">Nobody is waiting on you.' + (S.shares.length ? '' : ' Share a session first ("share this session" in its agent) so there is something to grant.') + '</div>')
    + (done.length ? '<h2>Answered</h2><table><tr><th>From</th><th>Asked for</th><th>Outcome</th></tr>' + done.map((r) => '<tr><td>@' + esc(r.from.handle) + '</td><td>' + esc(r.about) + '</td><td><span class="pill">' + esc(r.status) + (r.agentName ? ' · ' + esc(r.agentName) : '') + '</span></td></tr>').join('') + '</table>' : '')
    + '<h2>You asked</h2>' + (out.length ? '<table><tr><th>Person</th><th>Asked for</th><th>Status</th></tr>' + out.map((r) => '<tr><td>@' + esc(r.to.handle) + '</td><td>' + esc(r.about) + '</td><td><span class="pill ' + (r.status === 'granted' ? 'on' : r.status === 'pending' ? 'wait' : '') + '">' + esc(r.status) + '</span></td></tr>').join('') + '</table>' : '<div class="empty">Your agents ask for you: tell one "get the context on X from @person\\'s agent".</div>');
}
function access() {
  const opts = '<option value="*">all my shared agents</option>' + S.shares.filter((s) => !s.pending).map((s) => '<option value="' + esc(s.name) + '">' + esc(s.name) + '</option>').join('');
  const mates = S.people.filter((p) => !p.you);
  const given = S.grants.given || [], got = S.grants.received || [];
  return '<h1>Access</h1><p class="lede"><b>Read</b> lets their agents see an agent\\'s recent work. <b>Ask</b> lets them question it; your background copy answers, on your Claude usage. Teammates without a grant only see the names of your agents. Grants and revocations take effect at once.</p>'
    + '<div class="card row"><span>Let</span><select id="g-to">' + (mates.length ? mates.map((p) => '<option value="@' + esc(p.handle) + '">@' + esc(p.handle) + '</option>').join('') : '<option value="">nobody else is on the team yet</option>') + '</select>'
    + '<select id="g-level"><option value="read">read</option><option value="ask">ask</option></select><select id="g-agent">' + opts + '</select>'
    + '<select id="g-hours"><option value="">for good</option><option value="4">for 4 hours</option><option value="24">for a day</option><option value="168">for a week</option></select><button class="b p" id="g-go">Grant</button></div>'
    + (S.me?.accounts ? '<h2>Standing access</h2>' + (S.openTeams.length ? S.openTeams.map((t) => '<label class="card row"><span class="grow">Everyone on ' + esc(t.org ? t.org + ' / ' + t.name : t.name) + ' can</span><select data-open-team="' + esc(t.id) + '"><option value="off"' + (t.level ? '' : ' selected') + '>only what I grant</option><option value="read"' + (t.level === 'read' ? ' selected' : '') + '>read all my shared agents</option><option value="ask"' + (t.level === 'ask' ? ' selected' : '') + '>ask all my shared agents</option></select></label>').join('') : '<div class="empty">You are not on a team yet.</div>') : '<h2>Standing access</h2><label class="card row"><span class="grow">My whole team can</span><select id="open"><option value="off"' + (S.open ? '' : ' selected') + '>only what I grant</option><option value="read"' + (S.open === 'read' ? ' selected' : '') + '>read all my shared agents</option><option value="ask"' + (S.open === 'ask' ? ' selected' : '') + '>ask all my shared agents</option></select></label>')
    + '<h2>Who can reach my agents</h2>' + (given.length ? '<table><tr><th>Person</th><th>Level</th><th>Agent</th><th>Until</th><th></th></tr>' + given.map((g) => '<tr><td>@' + esc(g.to.handle) + '</td><td><span class="pill ' + g.level + '">' + g.level + '</span></td><td>' + esc(g.agentName || g.agent) + '</td><td class="meta">' + (g.expiresAt ? new Date(g.expiresAt).toLocaleString() : '-') + '</td><td><button class="b" data-act="revoke" data-id="' + esc(g.id) + '">Revoke</button></td></tr>').join('') + '</table>' : '<div class="empty">Nobody yet.</div>')
    + '<h2>What my agents can reach</h2>' + (S.reach.length ? S.reach.map((a) => '<div class="card row"><div class="grow"><span class="name">' + esc(a.address) + '</span> <span class="pill ' + a.level + '">' + (a.level === 'see' ? 'not shared with you' : a.level) + '</span> <span class="meta">' + (a.online ? '● online' : '○ offline') + '</span>' + (a.summary ? '<div class="sum">' + esc(a.summary) + '</div>' : '') + '</div></div>').join('') : '<div class="empty">' + (S.reachError ? esc(S.reachError) : 'Nothing shared with you yet.') + '</div>')
    + (got.length ? '<h2>Granted to me</h2><table><tr><th>From</th><th>Level</th><th>Agent</th></tr>' + got.map((g) => '<tr><td>@' + esc(g.owner.handle) + '</td><td>' + g.level + '</td><td>' + esc(g.agentName || g.agent) + '</td></tr>').join('') + '</table>' : '');
}
function activity() {
  const a = S.activity, cost = a.reduce((n, e) => n + (e.cost || 0), 0);
  return '<h1>Activity</h1><p class="lede">Every answer your agents\\' background copies gave, word for word. This is everything that left this machine besides the redacted summaries of recent work.</p>'
    + '<div class="row meta" style="margin-bottom:12px">' + a.length + ' answers · $' + cost.toFixed(3) + ' · ' + a.filter((e) => e.error).length + ' refused or failed</div>'
    + (a.length ? '<table><tr><th>When</th><th>Agent</th><th>Asked by</th><th>Question and answer</th><th>Cost</th></tr>' + a.map((e) => '<tr><td class="meta">' + ago(e.at) + '</td><td>' + esc(e.agent) + '</td><td>' + esc(e.from) + '</td><td><div class="qa">Q: ' + esc(e.question) + '\\n' + (e.error ? '<span class="err">not answered: ' + esc(e.error) + '</span>' : 'A: ' + esc(e.answer)) + '</div></td><td class="meta">' + (e.cost ? '$' + e.cost.toFixed(4) : '') + '</td></tr>').join('') + '</table>' : '<div class="empty">Your agents have not answered anyone yet.</div>');
}
function people() {
  return '<h1>Team</h1><p class="lede">' + esc(S.me?.team || '') + ' on ' + esc(S.me?.hub || '') + '. Everyone here sees the names of what the others share; reading and asking take a grant. ' + (S.me?.admin ? 'You started the team, so you can remove people: their agents leave and every grant to or from them ends.' : '') + '</p>'
    + '<div class="row" style="margin-bottom:14px"><button class="b p" data-act="invite">New invite link</button></div><pre class="qa card" id="invite-out" hidden></pre>'
    + (S.peopleError ? '<div class="empty err">' + esc(S.peopleError) + '</div>' : '<table><tr><th>Person</th><th>Shared agents</th><th>Now</th><th></th></tr>' + S.people.map((p) => '<tr><td>@' + esc(p.handle) + (p.you ? ' <span class="meta">(you)</span>' : '') + (p.admin ? ' <span class="pill">runs the team</span>' : '') + '</td><td>' + (p.shared || '-') + '</td><td class="meta">' + (p.online ? '● sharing' : '-') + '</td><td>' + (S.me?.admin && !p.you ? '<button class="b" data-act="remove" data-name="@' + esc(p.handle) + '">Remove</button>' : '') + '</td></tr>').join('') + '</table>');
}
function render() {
  $('#who').textContent = S.me ? '@' + S.me.handle + ' · ' + (S.worker ? 'worker running' : 'worker stopped') : 'Not connected: mesh join <invite>';
  $('#c-agents').textContent = S.shares.length || ''; $('#c-requests').textContent = (S.requests.incoming || []).filter((r) => r.status === 'pending').length || ''; $('#c-access').textContent = (S.grants.given || []).length || ''; $('#c-activity').textContent = S.activity.length || ''; $('#c-people').textContent = S.people.length || '';
  document.querySelectorAll('nav [data-tab]').forEach((b) => b.toggleAttribute('aria-current', b.dataset.tab === tab));
  $('#main').innerHTML = ({ agents, requests, access, activity, people })[tab]();
}
document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-tab]'); if (t) { tab = t.dataset.tab; location.hash = tab; return render(); }
  const a = e.target.closest('[data-act]'); if (a) { if (a.dataset.act === 'remove' && !confirmKill('Click again to remove ' + a.dataset.name + ' from the team.')) return; return act(a.dataset.act, { name: a.dataset.name, id: a.dataset.id }); }
  const q = e.target.closest('[data-req]'); if (q) { const id = q.dataset.req; return act('accept', { id, agent: $('#r-agent-' + id).value, level: $('#r-level-' + id).value }); }
  if (e.target.id === 'g-go') { if (!$('#g-to').value) return toast('Nobody else is on the team yet: send an invite from Team.'); return act('grant', { to: $('#g-to').value, level: $('#g-level').value, agent: $('#g-agent').value, hours: $('#g-hours').value }); }
  if (e.target.id === 'kill' && confirmKill()) act('off');
});
let armed = 0;
function confirmKill(msg) { if (Date.now() - armed < 4000) { armed = 0; return true; } armed = Date.now(); toast(msg || 'Click again to take every agent off the Mesh.'); return false; }
document.addEventListener('change', (e) => {
  if (e.target.dataset.budget != null) act('budget', { name: e.target.dataset.budget, budget: e.target.value });
  if (e.target.id === 'open') act('open', { level: e.target.value });
  if (e.target.dataset.openTeam) act('open', { level: e.target.value, team: e.target.dataset.openTeam });
  if (e.target.id === 'auto') act('autoApprove', { on: e.target.checked });
});
window.addEventListener('hashchange', () => { tab = location.hash.slice(1) || 'agents'; if (S) render(); });
load(); setInterval(() => { if (!document.querySelector('input:focus,select:focus')) load(); }, 5000);
</script></body></html>`;
