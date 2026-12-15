/* Development only: `npm run dev`, then open /app.html?demo to see the dashboard filled with made-up people,
   teams and agents. api.ts loads this module only when import.meta.env.DEV is true, so a build never ships it. */

const now = Date.now();
const min = 60_000, hour = 60 * min, day = 24 * hour;

const you = { id: "u-ada", name: "Ada Lovelace", handle: "ada", email: "ada@analytical.test", avatar: null };
const org = { id: "o-1", name: "Analytical Engines", slug: "analytical", role: "owner" as const };
const org2 = { id: "o-2", name: "Babbage Labs", slug: "babbage", role: "member" as const };

const teams = [
  { id: "t-all", name: "Everyone", org: org.id, everyone: true, admin: true },
  { id: "t-plat", name: "Platform", org: org.id, everyone: false, admin: true },
  { id: "t-pay", name: "Payments", org: org.id, everyone: false, admin: false },
  { id: "t2-all", name: "Everyone", org: org2.id, everyone: true, admin: false },
  { id: "t2-res", name: "Research", org: org2.id, everyone: false, admin: false },
];

const P = (handle: string, name: string, teamIds: string[], extra: Partial<{ trusted: boolean; shared: number; online: boolean }> = {}) =>
  ({ handle, name, you: false, teams: teams.filter((t) => teamIds.includes(t.id)).map((t) => t.name), teamIds, trusted: false, shared: 1, online: false, ...extra });

const people = [
  P("grace", "Grace Hopper", ["t-all", "t-plat", "t2-all"], { online: true, shared: 2 }),
  P("linus", "Linus Park", ["t-all", "t-plat", "t-pay"], { online: true }),
  P("margaret", "Margaret Hamilton", ["t-all", "t-pay"]),
  P("alan", "Alan Kay", [], { trusted: true, shared: 1, online: true }),
  P("katherine", "Katherine Johnson", ["t-all"], { shared: 0 }),
  P("edsger", "Edsger Dijkstra", [], { trusted: true, shared: 0 }),
  P("charles", "Charles Babbage", ["t2-all", "t2-res"], { online: true }),
  P("mary", "Mary Somerville", ["t2-all", "t2-res"]),
  P("john", "John Herschel", ["t2-all"], { shared: 0 }),
];

const A = (id: string, name: string, owner: string, kind: string, level: string, teamIds: string[], summary: string, online = true, updated = now - 4 * min) => ({
  id, local: id, address: `${owner}/${name}`, name, owner, kind, project: name, summary, online, updated, level,
  teams: teams.filter((t) => teamIds.includes(t.id)).map((t) => t.name), teamIds,
});

const agents = [
  A("a-api", "api-gateway", "ada", "claude", "owner", ["t-all", "t-plat", "t2-all"], "Moving rate limiting from the edge into the gateway, tests half green."),
  A("a-bill", "billing-migration", "ada", "codex", "owner", ["t-all", "t-pay"], "Porting invoices to the new ledger tables; dry run on staging."),
  A("a-web", "web-dashboard", "ada", "cursor", "owner", ["t-plat"], "Access grid redesign, monochrome pass.", false, now - 3 * hour),
  A("g-1", "infra-terraform", "grace", "claude", "ask", ["t-plat"], "Splitting the VPC module per region."),
  A("g-2", "oncall-notes", "grace", "opencode", "read", ["t-plat"], "Pager runbook clean-up."),
  A("l-1", "ledger-core", "linus", "codex", "read", ["t-pay"], "Double-entry invariants and their property tests."),
  A("m-1", "fraud-rules", "margaret", "claude", "see", ["t-pay"], "Scoring thresholds for card-not-present."),
  A("a-res", "research-notes", "ada", "claude", "owner", ["t2-all", "t2-res"], "Reading list and notes on the difference engine tables."),
  A("c-1", "difference-tables", "charles", "codex", "read", ["t2-res"], "Generating the logarithm tables and checking them."),
  A("k-1", "alan-sketches", "alan", "antigravity", "ask", [], "Prototype of the new onboarding flow."),
];

const grants: { given: Grant[]; received: Grant[] } = {
  given: [
    { id: "g-a", owner: { handle: "ada" }, to: { handle: "alan" }, agent: "a-web", agentName: "web-dashboard", level: "read" as const, expiresAt: now + 5 * hour, active: true },
    { id: "g-b", owner: { handle: "ada" }, to: { handle: "margaret" }, agent: "a-bill", agentName: "billing-migration", level: "ask" as const, expiresAt: now + 2 * day, active: true },
    { id: "g-d", owner: { handle: "ada" }, to: { handle: "linus" }, agent: "a-api", agentName: "api-gateway", level: "none" as const, expiresAt: null, active: true },
    { id: "g-e", owner: { handle: "ada" }, to: { handle: "mary" }, agent: "a-res", agentName: "research-notes", level: "ask" as const, expiresAt: null, active: true },
  ] as Grant[],
  received: [
    { id: "g-c", owner: { handle: "alan" }, to: { handle: "ada" }, agent: "k-1", agentName: "alan-sketches", level: "ask" as const, expiresAt: null, active: true },
  ],
};

const requests = {
  incoming: [
    { id: "r-1", from: { handle: "grace", name: "Grace Hopper" }, to: { handle: "ada" }, about: "Which header does the gateway read the tenant id from now?", level: "ask" as const, agent: "a-api", agentName: "api-gateway", status: "pending", createdAt: now - 6 * min },
    { id: "r-4", from: { handle: "john", name: "John Herschel" }, to: { handle: "ada" }, about: "What did you find about table errors in the 1830s editions?", level: "read" as const, agent: "a-res", agentName: "research-notes", status: "pending", createdAt: now - 12 * min },
    { id: "r-2", from: { handle: "katherine", name: "Katherine Johnson" }, to: { handle: "ada" }, about: "Context on the ledger dry run before I review the PR.", level: "read" as const, agent: "a-bill", agentName: "billing-migration", status: "pending", createdAt: now - 40 * min },
  ],
  outgoing: [
    { id: "r-3", from: { handle: "ada" }, to: { handle: "linus", name: "Linus Park" }, about: "How are refunds posted in ledger-core?", level: "ask" as const, agent: "l-1", agentName: "ledger-core", status: "pending", createdAt: now - 20 * min },
  ],
};

const trust = {
  trusted: [
    { id: "tr-1", user: "u-alan", handle: "alan", name: "Alan Kay" },
    { id: "tr-2", user: "u-edsger", handle: "edsger", name: "Edsger Dijkstra" },
  ],
  incoming: [{ id: "tr-3", from: { handle: "barbara", name: "Barbara Liskov" }, created: now - 2 * hour }],
  outgoing: [{ id: "tr-4", to: "dennis", created: now - day }],
};

const orgMembers = [
  { user: you.id, handle: "ada", name: you.name, role: "owner", joined: now - 40 * day, you: true },
  ...people.filter((p) => p.teamIds.includes("t-all")).map((p, i) => ({ user: `u-${p.handle}`, handle: p.handle, name: p.name, role: i === 0 ? "admin" : "member", joined: now - (30 - i * 4) * day, you: false })),
];

const teamMembers = (team: string) => [
  { user: you.id, handle: "ada", name: you.name, admin: teams.find((t) => t.id === team)?.admin ?? false, you: true },
  ...people.filter((p) => p.teamIds.includes(team)).map((p) => ({ user: `u-${p.handle}`, handle: p.handle, name: p.name, admin: p.handle === "grace", you: false })),
];

const open: Record<string, "read" | "ask" | null> = { "t-all": null, "t-plat": "ask", "t-pay": "read", "t2-all": null, "t2-res": "read" };

type Grant = { id: string; owner: { handle: string }; to: { handle: string }; agent: string; agentName: string; level: "read" | "ask" | "none"; expiresAt: number | null; active: boolean };
let seq = 0;
/* the demo remembers what you change, until the page reloads */
function grant(b: Record<string, unknown>) {
  const to = String(b.to || "").replace(/^@/, ""), agent = String(b.agent || "*");
  const level = (["ask", "none"].includes(String(b.level)) ? b.level : "read") as Grant["level"];
  const expiresAt = Number(b.hours) > 0 ? Date.now() + Number(b.hours) * hour : null;
  const was = grants.given.find((g) => g.to.handle === to && g.agent === agent);
  if (was) Object.assign(was, { level, expiresAt });
  else grants.given.unshift({ id: `g-new-${++seq}`, owner: { handle: "ada" }, to: { handle: to }, agent, agentName: agents.find((a) => a.local === agent)?.name || agent, level, expiresAt, active: true });
  return { grant: grants.given.find((g) => g.to.handle === to && g.agent === agent) };
}

/* Active agents: the sessions on Ada's two machines; Share flips to sharing, then shared a few seconds later */
const L = (id: string, kind: string, project: string, title: string | null, ago: number, device = "tk-1", extra = {}) => ({
  id, kind, project, title, at: Date.now() - ago, device, deviceName: device === "tk-1" ? "MacBook Pro" : "build-box", online: true, titles: device === "tk-1", shared: false, sharing: false, ...extra,
});
const locals = [
  L("4babb911-1c2d", "claude", "mesh", "Active agents page and sharing from the web", 20_000),
  L("9a031c84-77aa", "codex", "ledger", "Double-entry invariants, property tests", 50_000),
  L("a-api", "claude", "api-gateway", "Rate limiting moves into the gateway", 70_000, "tk-1", { shared: true }),
  L("3ecc6758-0b1e", "antigravity", "onboarding", "Prototype of the new onboarding flow", 25 * min),
  L("f4cc33c5-9e9e", "claude", "notes", "Reading list on the difference engine", 3 * hour),
  L("7fde3a8c-5f00", "codex", "infra", null, 40_000, "tk-2"),
  L("c001edbf-2b2b", "claude", "build-scripts", null, 2 * hour, "tk-2"),
];

export function demoRoute(route: string, body: Record<string, unknown> = {}): unknown {
  switch (route) {
    case "me": return { user: you, orgs: [org, org2] };
    case "local/list": return { sessions: locals.map((x) => ({ ...x, at: x.at })) };
    case "local/share": {
      const x = locals.find((l) => l.id === body.id && l.device === body.device);
      if (x) { x.sharing = true; setTimeout(() => { x.sharing = false; x.shared = true; }, 4000); }
      return { ok: true };
    }
    case "grant": return grant(body);
    case "revoke": grants.given = grants.given.filter((g) => g.id !== body.id); grants.received = grants.received.filter((g) => g.id !== body.id); return { ok: true };
    case "respond": {
      const r = requests.incoming.find((x) => x.id === body.id);
      if (r) { r.status = body.action === "grant" ? "granted" : "declined"; if (body.action === "grant") grant({ to: r.from.handle, agent: body.agent, level: body.level }); }
      return { ok: true };
    }
    case "invites": return { invites: [{ id: "i-1", org: { id: "o-3", name: "Difference Engine Co" }, role: "member", expires: now + 3 * day }] };
    case "trust/list": return trust;
    case "requests": return requests;
    case "agents": return { agents };
    case "grants": return grants;
    case "teams/list": return { teams };
    case "tokens": return { tokens: [{ id: "tk-1", label: "MacBook Pro", created: now - 20 * day, used: now - 3 * min }, { id: "tk-2", label: "build-box", created: now - 9 * day, used: now - 2 * day }] };
    case "members": return { members: people };
    case "open":
      if (body.set) open[String(body.team)] = body.level === "read" || body.level === "ask" ? body.level : null;
      return { level: open[String(body.team)] ?? null };
    /* not on the hub yet: the sharing panels' draft routes */
    case "share/team": {
      const a = agents.find((x) => x.id === body.agent), t = String(body.team);
      if (a && !a.teamIds.includes(t)) { a.teamIds.push(t); a.teams = teams.filter((x) => a.teamIds.includes(x.id)).map((x) => x.name); }
      if (body.level === "read" || body.level === "ask") open[t] = body.level;
      return { ok: true };
    }
    case "share/drop": {
      const a = agents.find((x) => x.id === body.agent);
      if (a) { a.teamIds = a.teamIds.filter((x) => x !== body.team); a.teams = teams.filter((x) => a.teamIds.includes(x.id)).map((x) => x.name); }
      return { ok: true };
    }
    case "unshare": { const i = agents.findIndex((x) => x.id === body.agent); if (i >= 0) agents.splice(i, 1); return { ok: true }; }
    case "org/members": return { members: orgMembers };
    case "org/domains": return { domains: [{ domain: "analytical.test", verified: true, txt: "mesh-verify=demo" }] };
    case "team/members": return { members: teamMembers(String(body.team)) };
    default: return { ok: true };
  }
}
