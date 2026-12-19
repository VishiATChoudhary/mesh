/* Who reaches one of your agents, and why, worked out the way the hub does it (people.mjs levelOf), from what the
   dashboard reads: `members` (each person's shared team ids and trust), `agents` (your agents' team ids), `grants`
   (given) and your open access per team id. Pure, so `node --test` loads it as is (test/reach.test.mjs).

   - What you set for one person (a grant, while the two of you are connected at all) wins: one for this agent before
     one for all of them. A 'none' grant closes the agent to them.
   - Failing that, open access counts on a team you share where the agent shows.
   - Sharing a team where the agent shows lets them see it listed.
   Teams are matched by id: names repeat across organizations (each has an "everyone"). */

const RANK = { none: 0, see: 1, read: 2, ask: 3 };
const better = (a, b) => (!b ? a : !a || RANK[b] > RANK[a] ? b : a);

/**
 * @param {{ teams: { id: string, name: string, everyone?: boolean }[], open: Record<string, string | null>, grants: { given: any[] } }} S
 * @param {{ handle: string, teamIds?: string[], trusted: boolean }} p
 * @param {{ local?: string, teamIds?: string[] }} a
 */
export function reachOf(S, p, a) {
  const via = [];
  const pt = p.teamIds || [], at = a.teamIds || [];
  const shared = S.teams.filter((t) => pt.includes(t.id) && at.includes(t.id));
  let level = null, team = null, set = null;
  if (shared.length) { level = "see"; via.push({ kind: "team", teams: shared, label: shared.map((t) => t.name).join(", ") }); }
  for (const t of shared) {
    const lv = S.open[t.id];
    if (lv) { team = better(team, lv); via.push({ kind: "open", teams: [t], label: t.name, level: lv }); }
  }
  if (pt.length > 0 || p.trusted) {
    const hits = S.grants.given.filter((g) => g.to.handle === p.handle && g.active && (g.agent === "*" || g.agent === a.local));
    const own = hits.filter((g) => g.agent !== "*");
    set = (own.length ? own : hits).reduce((x, g) => (!x || RANK[g.level] > RANK[x.level] ? g : x), null);
  }
  if (set) {
    via.push({ kind: "grant", label: set.agent === "*" ? "all your agents" : set.agentName || set.agent, grant: set });
    if (set.level !== "none") level = set.level;
  } else level = better(level, team);
  return { level, via, set, team };
}

/* team names as people say them: an "everyone" team is the whole organization, and goes unsaid next to others */
export function teamsSaid(teams) {
  const named = teams.filter((t) => !t.everyone);
  return named.length ? named.map((t) => t.name).join(", ") : "the whole organization";
}
