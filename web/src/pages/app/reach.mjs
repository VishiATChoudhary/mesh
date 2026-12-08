/* Who reaches one of your agents, and why, worked out the way the hub does it (people.mjs levelOf), from what the
   dashboard reads: `members` (each person's shared team ids and trust), `agents` (your agents' team ids), `grants`
   (given) and your open access per team id. Pure, so `node --test` loads it as is (test/reach.test.mjs).

   - A grant counts while the two of you are connected at all: any shared team or trust, wherever the agent shows.
   - Open access counts on a team you share where the agent shows.
   - Sharing a team where the agent shows lets them see it.
   Teams are matched by id: names repeat across organizations (each has an "everyone"). */

const RANK = { see: 1, read: 2, ask: 3 };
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
  let level = null;
  if (shared.length) { level = "see"; via.push({ kind: "team", teams: shared, label: shared.map((t) => t.name).join(", ") }); }
  for (const t of shared) {
    const lv = S.open[t.id];
    if (lv) { level = better(level, lv); via.push({ kind: "open", teams: [t], label: t.name, level: lv }); }
  }
  if (pt.length > 0 || p.trusted) {
    for (const g of S.grants.given) {
      if (g.to.handle !== p.handle || !g.active) continue;
      if (g.agent !== "*" && g.agent !== a.local) continue;
      level = better(level, g.level);
      via.push({ kind: "grant", label: g.agent === "*" ? "all your agents" : g.agentName || g.agent, grant: g });
    }
  }
  return { level, via };
}

/* team names as people say them: an "everyone" team is the whole organization, and goes unsaid next to others */
export function teamsSaid(teams) {
  const named = teams.filter((t) => !t.everyone);
  return named.length ? named.map((t) => t.name).join(", ") : "the whole organization";
}
