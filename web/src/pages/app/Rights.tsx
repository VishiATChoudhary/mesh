import { useEffect, useState } from "react";
import { post } from "../../lib/api";
import { Select, useApp } from "./bits";
import { RIGHTS, asRight, nameOf, reachOf, rightName, type Agent, type Person, type Right, type State, type Team } from "./data";

/* One person's right on one agent ("*": on all your agents), set the way the hub reads it: what you set for a
   person wins over their team's setting, so choosing what the team would give anyway clears your own setting. */

type Target = { local?: string; teamIds?: string[]; name?: string };
const ALL = (S: State, teamIds?: string[]): Target => ({ local: "*", teamIds: teamIds || S.teams.map((t) => t.id), name: "all your agents" });

export function rightOf(S: State, p: Person, a: Target) {
  const r = reachOf(S, p, a);
  const own = r.set && r.set.agent === a.local ? r.set : null;
  const without = own ? reachOf({ ...S, grants: { ...S.grants, given: S.grants.given.filter((g) => g.id !== own.id) } }, p, a) : r;
  return { r, own, now: asRight(r.level), base: asRight(without.level) };
}

export function useSetRight() {
  const { S, act } = useApp();
  return (p: Person, a: Target, want: Right, hours?: number) => {
    const { own, base } = rightOf(S, p, a);
    const what = a.local === "*" ? "all your agents" : a.name || "it";
    const said = want === "none" ? `${nameOf(p)} has no access to ${what} now.` : `${nameOf(p)} ${want === "read" ? "can view" : "can ask"} ${what} now.`;
    if (want === base && !hours) return own ? act(() => post("revoke", { id: own.id }), said) : Promise.resolve(true);
    return act(() => post("grant", { to: `@${p.handle}`, agent: a.local, level: want, ...(hours ? { hours } : {}) }), (r) => {
      const mailed = (r as { mailed?: boolean })?.mailed;
      return mailed ? `${said} We emailed them.` : mailed === false ? `${said} No email went out.` : said;
    });
  };
}

/* the dropdown: shows the right as it is now, applies at once */
export function RightSelect({ p, a, label }: { p: Person; a: Target; label?: string }) {
  const { S } = useApp();
  const set = useSetRight();
  const { now } = rightOf(S, p, a);
  const [shown, setShown] = useState<Right>(now);
  useEffect(() => setShown(now), [now]);
  return (
    <Select className="right-sel" value={shown} aria-label={label || `${nameOf(p)} on ${a.name || "this agent"}`}
      onChange={async (e) => { const v = e.target.value as Right; setShown(v); if (!(await set(p, a, v))) setShown(now); }}>
      {RIGHTS.map((x) => <option key={x.value} value={x.value}>{x.name}</option>)}
    </Select>
  );
}

/* what everyone on a team can do with your agents there, unless you set something else for one of them */
export function TeamRightSelect({ team }: { team: Team }) {
  const { S, act } = useApp();
  const now: Right = asRight(S.open[team.id]);
  const [shown, setShown] = useState<Right>(now);
  useEffect(() => setShown(now), [now]);
  const name = team.everyone ? "everyone in the organization" : `everyone on ${team.name}`;
  return (
    <Select className="right-sel" value={shown} aria-label={`What ${name} can do`}
      onChange={async (e) => {
        const v = e.target.value as Right; setShown(v);
        const ok = await act(() => post("open", { set: true, team: team.id, level: v === "none" ? "off" : v }),
          v === "none" ? `Closed: ${name} no longer views or asks your agents there.` : `${name[0].toUpperCase()}${name.slice(1)} ${v === "read" ? "can view" : "can ask"} your agents there.`);
        if (!ok) setShown(now);
      }}>
      {RIGHTS.map((x) => <option key={x.value} value={x.value}>{x.name}</option>)}
    </Select>
  );
}

/* where a right comes from, in a few words */
export function fromWhere(S: State, p: Person, a: Agent | Target) {
  const { r, own } = rightOf(S, p, a);
  if (own) return own.expiresAt ? "set for them, for now" : "set for them";
  if (r.set) return "set for them on all your agents";
  const open = r.via.filter((v) => v.kind === "open");
  if (open.length) return `from ${open.map((v) => (v.teams[0].everyone ? "everyone" : v.teams[0].name)).join(", ")}`;
  return r.level === "see" ? "listed on a shared team" : "";
}

export { rightName };
