import { post } from "../../lib/api";

/* Everything the dashboard shows, read in one go from the same routes the old page used. Nothing here is invented:
   every number on the page is a count of something below. */

export type Level = "see" | "read" | "ask";
export type Role = "owner" | "admin" | "member";
export type User = { id: string; name: string; handle: string; email?: string; avatar?: string | null };
export type Org = { id: string; name: string; slug: string; role: Role; picture?: string | null };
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
  online: boolean; updated: number; level: Level | "owner"; teams: string[]; teamIds?: string[]; granted?: boolean;
};
export type Grant = {
  id: string; owner: { handle: string }; to: { handle: string }; agent: string; agentName?: string | null;
  level: "read" | "ask" | "none"; expiresAt: number | null; active: boolean;
};
export type Team = { id: string; name: string; org: string; everyone: boolean; admin: boolean };
export type Token = { id: string; label: string; created: number; used: number | null };
export type Person = { handle: string; name: string; you: boolean; teams: string[]; teamIds?: string[]; trusted: boolean; shared: number; online: boolean };
export type OrgMember = { user: string; handle: string; name: string; role: Role; joined: number; you: boolean };
export type Domain = { domain: string; verified: boolean; txt: string };
export type TeamMember = { user: string; handle: string; name: string; admin: boolean; you: boolean };

export type State = {
  user: User; orgs: Org[]; domains: string[]; invites: Invitation[]; trust: TrustState;
  requests: { incoming: Request[]; outgoing: Request[] };
  agents: Agent[]; grants: { given: Grant[]; received: Grant[] }; teams: Team[]; tokens: Token[]; people: Person[];
  open: Record<string, "read" | "ask" | null>;
};

const soft = <T,>(p: Promise<T>, fallback: T) => p.catch(() => fallback);

export async function loadAll(): Promise<State> {
  const [me, invites, trust, requests, agents, grants, teams, tokens, people] = await Promise.all([
    post<{ user: User; orgs: Org[]; domains?: string[] }>("me"),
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
    user: me.user, orgs: me.orgs, domains: me.domains || [], invites: invites.invites, trust, requests, agents: agents.agents, grants, teams: teams.teams,
    tokens: tokens.tokens, people: people.members, open: Object.fromEntries(open),
  };
}

export const mine = (S: State) => S.agents.filter((a) => a.level === "owner");
export const pending = (S: State) => S.requests.incoming.filter((r) => r.status === "pending");
export const isAdmin = (o?: Org | null) => !!o && (o.role === "owner" || o.role === "admin");

/* who reaches what lives in reach.mjs, a plain module the tests load directly */
export { reachOf, teamsSaid } from "./reach.mjs";
export type { Reach, Via } from "./reach.mjs";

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

/* the teams behind a list of ids, as the dashboard knows them */
export const teamsOf = (S: State, ids?: string[]) => S.teams.filter((t) => (ids || []).includes(t.id));

/* ── organizations ──
   The dashboard shows one organization at a time. Its teams, the people on them (plus people you trust, who belong
   to none), your agents that show on its teams and the agents of others you reach there or by grant. Grants and
   each person's full team list are kept whole: reach is worked out the hub's way, across organizations. */
export function scope(S: State, org: string | null): State {
  if (!org || !S.orgs.some((o) => o.id === org)) return S;
  const teams = S.teams.filter((t) => t.org === org);
  const ids = new Set(teams.map((t) => t.id));
  const on = (x?: string[]) => (x || []).some((t) => ids.has(t));
  const people = S.people.filter((p) => p.you || on(p.teamIds) || p.trusted);
  const here = new Set(people.map((p) => p.handle));
  const agents = S.agents.filter((a) => (a.level === "owner" ? on(a.teamIds) : on(a.teamIds) || a.granted));
  return {
    ...S, teams, people, agents,
    grants: { given: S.grants.given.filter((g) => here.has(g.to.handle)), received: S.grants.received.filter((g) => here.has(g.owner.handle)) },
    requests: { incoming: S.requests.incoming.filter((r) => here.has(r.from.handle)), outgoing: S.requests.outgoing.filter((r) => here.has(r.to.handle)) },
  };
}

/* ── the words for what someone may do with one of your agents ── */
export type Right = "none" | "read" | "ask";
export const RIGHTS: { value: Right; name: string; says: string }[] = [
  { value: "none", name: "No access", says: "They may see it listed on a team you share, nothing more." },
  { value: "read", name: "Can view", says: "Their agent reads what yours has worked on." },
  { value: "ask", name: "Can ask", says: "Their agent questions a read-only copy of yours. Answers run on your usage." },
];
export const rightName = (r: Right | Level | null | undefined) => (r === "read" ? "Can view" : r === "ask" ? "Can ask" : "No access");
export const asRight = (l: Level | "none" | null | undefined): Right => (l === "read" || l === "ask" ? l : "none");
