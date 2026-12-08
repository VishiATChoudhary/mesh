import { post } from "../../lib/api";

/* Everything the dashboard shows, read in one go from the same routes the old page used. Nothing here is invented:
   every number on the page is a count of something below. */

export type Level = "see" | "read" | "ask";
export type Role = "owner" | "admin" | "member";
export type User = { id: string; name: string; handle: string; email?: string; avatar?: string | null };
export type Org = { id: string; name: string; slug: string; role: Role };
export type Invitation = { id: string; org: { id: string; name: string }; role: Role; expires: number };
export type TrustState = {
  trusted: { id: string; user: string; handle: string; name: string }[];
  incoming: { id: string; from: { handle: string; name?: string }; created: number }[];
  outgoing: { id: string; to: string; created: number }[];
};
export type Request = {
  id: string; from: { handle: string; name?: string }; to: { handle: string; name?: string }; about: string;
  level: "read" | "ask"; agent: string | null; agentName: string | null; status: "pending" | "granted" | "declined" | string; createdAt: number;
};
export type Agent = {
  id: string; local?: string; address: string; name: string; owner: string; kind: string; project: string; summary: string;
  online: boolean; updated: number; level: Level | "owner"; teams: string[]; granted?: boolean;
};
export type Grant = {
  id: string; owner: { handle: string }; to: { handle: string }; agent: string; agentName?: string | null;
  level: "read" | "ask"; expiresAt: number | null; active: boolean;
};
export type Team = { id: string; name: string; org: string; everyone: boolean; admin: boolean };
export type Token = { id: string; label: string; created: number; used: number | null };
export type Person = { handle: string; name: string; you: boolean; teams: string[]; trusted: boolean; shared: number; online: boolean };
export type OrgMember = { user: string; handle: string; name: string; role: Role; joined: number; you: boolean };
export type Domain = { domain: string; verified: boolean; txt: string };
export type TeamMember = { user: string; handle: string; name: string; admin: boolean; you: boolean };

export type State = {
  user: User; orgs: Org[]; invites: Invitation[]; trust: TrustState;
  requests: { incoming: Request[]; outgoing: Request[] };
  agents: Agent[]; grants: { given: Grant[]; received: Grant[] }; teams: Team[]; tokens: Token[]; people: Person[];
  open: Record<string, "read" | "ask" | null>;
};

const soft = <T,>(p: Promise<T>, fallback: T) => p.catch(() => fallback);

export async function loadAll(): Promise<State> {
  const [me, invites, trust, requests, agents, grants, teams, tokens, people] = await Promise.all([
    post<{ user: User; orgs: Org[] }>("me"),
    soft(post<{ invites: Invitation[] }>("invites"), { invites: [] }),
    soft(post<TrustState>("trust/list"), { trusted: [], incoming: [], outgoing: [] }),
    soft(post<{ incoming: Request[]; outgoing: Request[] }>("requests"), { incoming: [], outgoing: [] }),
    soft(post<{ agents: Agent[] }>("agents"), { agents: [] }),
    soft(post<{ given: Grant[]; received: Grant[] }>("grants"), { given: [], received: [] }),
    soft(post<{ teams: Team[] }>("teams/list"), { teams: [] }),
    soft(post<{ tokens: Token[] }>("tokens"), { tokens: [] }),
    soft(post<{ members: Person[] }>("members"), { members: [] }),
  ]);
  const open = await Promise.all(teams.teams.map((t) =>
    soft(post<{ level: "read" | "ask" | null }>("open", { team: t.id }), { level: null }).then((r) => [t.id, r.level] as const)));
  return {
    user: me.user, orgs: me.orgs, invites: invites.invites, trust, requests, agents: agents.agents, grants, teams: teams.teams,
    tokens: tokens.tokens, people: people.members, open: Object.fromEntries(open),
  };
}

export const mine = (S: State) => S.agents.filter((a) => a.level === "owner");
export const pending = (S: State) => S.requests.incoming.filter((r) => r.status === "pending");
export const isAdmin = (o?: Org | null) => !!o && (o.role === "owner" || o.role === "admin");

const RANK: Record<string, number> = { see: 1, read: 2, ask: 3 };
const better = (a: Level | null, b: Level | null | undefined): Level | null => (!b ? a : !a || RANK[b] > RANK[a] ? b : a);

/* Why someone reaches one of your agents, the way the hub decides it (people.mjs): sharing a team the agent is on lets
   them see it; your open access on that team, or a grant (while you share a team or trust each other), raises it. */
export type Reach = { level: Level | null; via: { kind: "team" | "open" | "grant"; label: string; grant?: Grant }[] };

export function reachOf(S: State, p: Person, a: Agent): Reach {
  const via: Reach["via"] = [];
  const shared = p.teams.filter((t) => a.teams.includes(t));
  let level: Level | null = null;
  if (shared.length) { level = "see"; via.push({ kind: "team", label: shared.join(", ") }); }
  for (const t of S.teams) {
    const lv = S.open[t.id];
    if (lv && shared.includes(t.name)) { level = better(level, lv); via.push({ kind: "open", label: t.name }); }
  }
  if (shared.length || p.trusted) {
    for (const g of S.grants.given) {
      if (g.to.handle !== p.handle || !g.active) continue;
      if (g.agent !== "*" && g.agent !== a.local) continue;
      level = better(level, g.level);
      via.push({ kind: "grant", label: g.agent === "*" ? "all your agents" : g.agentName || g.agent, grant: g });
    }
  }
  return { level, via };
}

/* ── time ── */
export function ago(t?: number | null) {
  if (!t) return "never";
  const s = (Date.now() - t) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  if (s < 86400 * 14) return `${Math.round(s / 86400)} d ago`;
  return new Date(t).toLocaleDateString();
}
export function left(t: number) {
  const s = (t - Date.now()) / 1000;
  if (s <= 0) return "ended";
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min left`;
  if (s < 86400 * 2) return `${Math.round(s / 3600)} h left`;
  return `${Math.round(s / 86400)} days left`;
}
export const when = (t: number) => new Date(t).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
export const nameOf = (u: { name?: string | null; handle: string }) => u.name || `@${u.handle}`;

/* a list of team names as people say it: "everyone" is the whole organization, and it goes unsaid next to others */
export function teamsSaid(label: string | string[]) {
  const named = (Array.isArray(label) ? label : label.split(", ")).filter((t) => t !== "everyone");
  return named.length ? named.join(", ") : "the whole organization";
}
