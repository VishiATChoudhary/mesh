import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { KeyRound, X } from "../../ui/icons";
import { Orb } from "../../ui/Orb";
import { Button } from "../../ui/Button";
import { Empty, Kind, Select, useApp } from "./bits";
import { rightOf, useSetRight } from "./Rights";
import { RIGHTS, left, mine, nameOf, rightName, teamsSaid, type Agent, type Level, type Person, type Right } from "./data";

const HOURS = [{ v: "", label: "until you change it" }, { v: "4", label: "for 4 hours" }, { v: "24", label: "for a day" }, { v: "168", label: "for a week" }];
const SHORT: Record<Level, string> = { see: "", read: "View", ask: "Ask" };

/* ══ The access table (Home, "Table" view) ═════════════════
   People down the side, your agents across the top, and in every cell what that person can do with that agent right
   now, worked out the hub's way (reach.mjs). A dot marks a right you set for that person rather than one that comes
   from their team. Picking a cell opens a side panel that says why, and changes it. */

export function AccessTable() {
  const { S } = useApp();
  const agents = mine(S);
  const people = S.people.filter((p) => !p.you);
  const [cell, setCell] = useState<{ p: string; a: string } | null>(null);
  const picked = cell && { p: people.find((x) => x.handle === cell.p), a: agents.find((x) => x.id === cell.a) };

  useEffect(() => {
    if (!cell) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setCell(null);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [cell]);

  if (!people.length) return <Empty icon={<KeyRound size={20} />}>Nobody shares a team with you or trusts you yet.</Empty>;

  return (
    <>
      <div className="grid-wrap">
        <table className="grid">
          <thead>
            <tr>
              <th scope="col" className="grid-corner"><span className="sr-only">Person</span></th>
              {agents.map((a) => <th key={a.id} scope="col"><span className="grid-agent"><Kind kind={a.kind} />{a.name}</span></th>)}
            </tr>
          </thead>
          <tbody>
            {people.map((p) => (
              <tr key={p.handle} data-on={cell?.p === p.handle || undefined}>
                <th scope="row"><span className="grid-person"><Orb seed={p.handle} size={26} /><span>{nameOf(p)}<small>@{p.handle}{p.trusted ? ", trusted" : ""}</small></span></span></th>
                {agents.map((a) => {
                  const { r, own } = rightOf(S, p, a);
                  const on = cell?.p === p.handle && cell?.a === a.id;
                  const word = r.level ? SHORT[r.level] : "";
                  return (
                    <td key={a.id}>
                      <button type="button" className="cell" data-level={r.level || undefined} aria-pressed={on}
                        aria-label={`${nameOf(p)} on ${a.name}: ${rightName(r.level)}`}
                        onClick={() => setCell(on ? null : { p: p.handle, a: a.id })}>
                        {word ? <span className="cell-word">{word}</span> : <i className="cell-none" />}
                        {(own || r.set) && <i className="cell-own" title="Set for this person" />}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="grid-legend t-fine">
        <span><span className="cell-word">View</span> can view</span>
        <span><span className="cell-word">Ask</span> can ask</span>
        <span><i className="cell-none" /> no access</span>
        <span><i className="cell-own" /> set for that person, not from their team</span>
        <span>Pick a cell to see why, and to change it.</span>
      </div>
      <AnimatePresence>
        {picked?.p && picked.a && <Side key={`${cell!.p}:${cell!.a}`} p={picked.p} a={picked.a} close={() => setCell(null)} />}
      </AnimatePresence>
    </>
  );
}

/* why one person has what they have on one agent, in a sentence, and the three choices to change it */
function Side({ p, a, close }: { p: Person; a: Agent; close: () => void }) {
  const { S } = useApp();
  const set = useSetRight();
  const { r, own, now, base } = rightOf(S, p, a);
  const [hours, setHours] = useState("");
  const connected = (p.teamIds || []).length > 0 || p.trusted;
  const who = nameOf(p).split(" ")[0];
  const open = r.via.filter((v) => v.kind === "open");
  const team = r.via.find((v) => v.kind === "team");

  const why = own
    ? `You set this for ${who}${own.expiresAt ? `, ${left(own.expiresAt)}` : ""}.`
    : r.set
      ? `You set ${rightName(r.set.level)} for ${who} on all your agents.`
      : open.length
        ? `${rightName(r.level)} because ${teamsSaid(open.flatMap((v) => v.teams))} is set to ${rightName(open[0].kind === "open" ? open[0].level : null)}.`
        : team
          ? `${who} sees it listed on ${teamsSaid(team.teams)}, and that team is set to No access.`
          : `${who} does not share a team with you where ${a.name} shows.`;

  return (
    <>
      <motion.div className="side-scrim" onClick={close} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.12 }} />
      <motion.aside className="side" role="dialog" aria-label={`${nameOf(p)} on ${a.name}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.12 }}>
        <header className="side-head">
          <Orb seed={p.handle} size={36} />
          <div><b>{nameOf(p)}</b><small>on <Kind kind={a.kind} /> {a.name}</small></div>
          <button type="button" className="icon-btn" onClick={close} aria-label="Close"><X size={16} /></button>
        </header>

        <p className="side-now">{rightName(r.level)}</p>
        <p className="side-why">{why}</p>

        {connected ? (
          <>
            <div className="side-choices" role="radiogroup" aria-label={`What ${who} can do with ${a.name}`}>
              {RIGHTS.map((x) => (
                <button key={x.value} type="button" role="radio" aria-checked={now === x.value} className="choice"
                  onClick={() => set(p, a, x.value as Right, hours ? Number(hours) : undefined)}>
                  <b>{x.name}{x.value === base && team ? <span className="choice-tag">team setting</span> : null}</b>
                  <small>{x.says}</small>
                </button>
              ))}
            </div>
            <label className="side-for"><span>Lasts</span>
              <Select value={hours} onChange={(e) => setHours(e.target.value)}>
                {HOURS.map((h) => <option key={h.v} value={h.v}>{h.label}</option>)}
              </Select>
            </label>
            {own && <Button variant="ghost" onClick={() => set(p, a, base)}>Back to the team setting ({rightName(base)})</Button>}
          </>
        ) : <p className="t-fine">You no longer share a team or trust each other, so nothing you set would apply.</p>}
      </motion.aside>
    </>
  );
}
