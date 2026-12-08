import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { KeyRound, Plus, X } from "lucide-react";
import { post } from "../../lib/api";
import { Orb } from "../../ui/Orb";
import { Badge, LEVELS } from "../../ui/Badge";
import { Button } from "../../ui/Button";
import { MagneticSelect } from "../../blocks/magnet-select/MagneticSelect";
import { Empty, ExpiryRing, Head, Kind, PageHead, PressTwice, Select, useApp } from "./bits";
import { OpenSwitch } from "./Teams";
import { ago, left, mine, nameOf, reachOf, teamsOf, teamsSaid, when, type Agent, type Grant, type Level, type Person } from "./data";

const TONE: Record<Level, string> = { see: "var(--lvl-see)", read: "var(--lvl-read)", ask: "var(--lvl-ask)" };
const HOURS = [{ v: "", label: "until I revoke it" }, { v: "4", label: "4 hours" }, { v: "24", label: "a day" }, { v: "168", label: "a week" }];
const what = (g: Grant) => (g.agent === "*" ? "all shared agents" : g.agentName || g.agent);

/* ══ The access grid ══════════════════════════════════════
   People down the side, your agents across the top, and in every cell the level the hub would give that person on
   that agent right now, worked out the hub's way (data.ts reachOf). Picking a cell opens what made it so, with the
   grant to change it. */

export function Access() {
  const { S, act } = useApp();
  const agents = mine(S);
  const people = S.people.filter((p) => !p.you);
  const [cell, setCell] = useState<{ p: string; a: string } | null>(null);
  const G = S.grants;
  const reachViaTeams = S.agents.filter((a) => a.level !== "owner" && a.level !== "see" && !a.granted);

  return (
    <>
      <PageHead title="Access" lede={<><b>Read</b> lets someone's agents see what an agent has been working on. <b>Ask</b> lets them question it; your read-only copy answers, on your own usage. Changes here take effect at once.</>} />

      <section className="block">
        <Head title="Who can reach your agents" note={agents.length && people.length ? "Pick a square to see why, and to change it." : undefined} />
        {agents.length && people.length ? (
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
                      const r = reachOf(S, p, a);
                      const on = cell?.p === p.handle && cell?.a === a.id;
                      const ends = r.via.flatMap((v) => (v.kind === "grant" && v.grant.expiresAt ? [v.grant.expiresAt] : [])).sort((x, y) => x - y)[0];
                      return (
                        <td key={a.id}>
                          <button type="button" className="cell" data-level={r.level || undefined} aria-pressed={on}
                            style={r.level ? { ["--lvl" as string]: TONE[r.level] } : undefined}
                            aria-label={`${nameOf(p)} on ${a.name}: ${r.level ? `can ${r.level}` : "no access"}`}
                            onClick={() => setCell(on ? null : { p: p.handle, a: a.id })}>
                            {r.level ? <Level3 level={r.level} /> : <i className="cell-none" />}
                            {ends && <span className="cell-ring"><ExpiryRing until={ends} size={16} tone={TONE[r.level!]} /></span>}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            <AnimatePresence>
              {cell && (() => {
                const p = people.find((x) => x.handle === cell.p), a = agents.find((x) => x.id === cell.a);
                return p && a ? <CellEditor key={`${cell.p}:${cell.a}`} p={p} a={a} close={() => setCell(null)} /> : null;
              })()}
            </AnimatePresence>
          </div>
        ) : (
          <Empty icon={<KeyRound size={20} />}>{agents.length ? "Nobody shares a team with you or trusts you yet." : "Share a session first: say \"share this session\" in Claude Code or Codex."}</Empty>
        )}
        <div className="grid-legend t-fine">
          {(["see", "read", "ask"] as Level[]).map((l) => <span key={l}><Level3 level={l} small /> {LEVELS[l].says}</span>)}
        </div>
      </section>

      <section className="block">
        <Head title="Grants you gave" note="A grant lasts while you still share a team or trust each other." />
        {G.given.length ? (
          <ul className="rows">
            {G.given.map((g) => (
              <li key={g.id} className="row">
                <ExpiryRing until={g.expiresAt} tone={TONE[g.level]} />
                <div className="row-main">
                  <b>@{g.to.handle} <Badge level={g.level} quiet /> {what(g)}</b>
                  <small>{g.expiresAt ? `${left(g.expiresAt)}, ends ${when(g.expiresAt)}` : "until you revoke it"}{!g.active && <span className="tag-wait">paused: no shared team or trust</span>}</small>
                </div>
                <PressTwice label="Revoke" armed="Press again to revoke" onConfirm={() => act(() => post("revoke", { id: g.id }), `Revoked. @${g.to.handle} can no longer ${g.level} ${what(g)}.`)} />
              </li>
            ))}
          </ul>
        ) : <Empty>Nobody has a grant from you.</Empty>}
      </section>

      {S.teams.length > 0 && (
        <section className="block">
          <Head title="Open access per team" note="Lets everyone on a team read or ask all your shared agents on it. Never implied; off until you turn it on." />
          <ul className="rows">
            {S.teams.map((t) => (
              <li key={t.id} className="row">
                <div className="row-main"><b>Everyone on {t.everyone ? "the whole organization" : t.name}</b><small>{S.orgs.find((o) => o.id === t.org)?.name}</small></div>
                <OpenSwitch team={t} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="block">
        <Head title="What you can reach" />
        {G.received.length || reachViaTeams.length ? (
          <ul className="rows">
            {G.received.map((g) => (
              <li key={g.id} className="row">
                <ExpiryRing until={g.expiresAt} tone={TONE[g.level]} />
                <div className="row-main">
                  <b>{what(g)} of @{g.owner.handle} <Badge level={g.level} quiet /></b>
                  <small>granted to you, {g.expiresAt ? left(g.expiresAt) : "until they revoke it"}{!g.active && <span className="tag-wait">paused</span>}</small>
                </div>
                <PressTwice variant="quiet" label="Give up" armed="Press again to give it up" onConfirm={() => act(() => post("revoke", { id: g.id }), `You gave up ${what(g)} of @${g.owner.handle}.`)} />
              </li>
            ))}
            {reachViaTeams.map((a) => (
              <li key={a.id} className="row">
                <span className="ring ring-team" style={{ ["--lvl" as string]: TONE[a.level as Level] }}><i className="dot" data-on={a.online || undefined} /></span>
                <div className="row-main"><b>{a.address} <Badge level={a.level as Level} quiet /></b><small>open to you on {teamsSaid(teamsOf(S, a.teamIds))}, by its owner</small></div>
              </li>
            ))}
          </ul>
        ) : <Empty>Nothing is shared with you yet. Your agents ask for access with <code>mesh request</code>, and you see the answer here.</Empty>}
      </section>

      {S.requests.outgoing.length > 0 && (
        <section className="block">
          <Head title="Requests you sent" />
          <ul className="rows">
            {S.requests.outgoing.map((r) => (
              <li key={r.id} className="row">
                <Orb seed={r.to.handle} size={32} />
                <div className="row-main">
                  <b>@{r.to.handle}{r.agentName ? <>, {r.agentName}</> : null} <Badge level={r.level} quiet /></b>
                  <span className="row-quote">{r.about}</span>
                  <small>{ago(r.createdAt)}</small>
                </div>
                <span className="status" data-status={r.status}>{r.status === "pending" ? "waiting" : r.status}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

/* the level as three rising steps, filled up to it: the same ladder the badge draws, big enough to be the cell */
function Level3({ level, small }: { level: Level; small?: boolean }) {
  const n = LEVELS[level].rank;
  return (
    <span className="lvl3" data-small={small || undefined} style={{ ["--lvl" as string]: TONE[level] }} aria-hidden="true">
      {[1, 2, 3].map((k) => <b key={k} data-on={k <= n || undefined} />)}
    </span>
  );
}

function CellEditor({ p, a, close }: { p: Person; a: Agent; close: () => void }) {
  const { S, act } = useApp();
  const r = reachOf(S, p, a);
  /* the form starts from the grant they already have here, if any (one for this agent before one for all) */
  const had = r.via.flatMap((v) => (v.kind === "grant" ? [v.grant] : [])).sort((x, y) => Number(x.agent === "*") - Number(y.agent === "*"))[0];
  const [level, setLevel] = useState<"read" | "ask">(had?.level || "read");
  const [hours, setHours] = useState("");
  const [scope, setScope] = useState<string>(had?.agent === "*" ? "*" : a.local || "*");
  const connected = (p.teamIds || []).length > 0 || p.trusted;
  return (
    <motion.div className="cell-edit" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 4 }} transition={{ duration: 0.2 }}>
      <div className="cell-edit-head">
        <Orb seed={p.handle} size={30} />
        <p><b>{nameOf(p)}</b> on <b>{a.name}</b>: {r.level ? <Badge level={r.level} /> : <span className="t-fine">no access</span>}</p>
        <button type="button" className="icon-btn" onClick={close} aria-label="Close"><X size={16} /></button>
      </div>
      {r.via.length > 0 && (
        <ul className="cell-why">
          {r.via.map((v, i) => (
            <li key={i}>
              {v.kind === "team" && <>Can see it because you are both on <b>{teamsSaid(v.teams)}</b>, where it shows.</>}
              {v.kind === "open" && <>You opened <b>{teamsSaid(v.teams)}</b>, so everyone on it can {v.level} your agents there.</>}
              {v.kind === "grant" && v.grant && (
                <span className="cell-grant">
                  <ExpiryRing until={v.grant.expiresAt} size={22} tone={TONE[v.grant.level]} />
                  <span>Your grant: {v.grant.level} on {v.label}, {v.grant.expiresAt ? left(v.grant.expiresAt) : "until you revoke it"}.</span>
                  <PressTwice label="Revoke" onConfirm={() => act(() => post("revoke", { id: v.grant!.id }), `Revoked. @${p.handle} can no longer ${v.grant!.level} ${v.label}.`)} />
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {connected ? (
        <form className="composer composer-tight" onSubmit={(e) => { e.preventDefault(); act(() => post("grant", { to: `@${p.handle}`, level, agent: scope, ...(hours ? { hours: Number(hours) } : {}) }), `Granted. @${p.handle} can ${level} ${scope === "*" ? "all your shared agents" : a.name}.`); }}>
          <div className="field"><span>Let them</span>
            <MagneticSelect size="sm" label="Level" value={level} onChange={setLevel} options={[{ value: "read", label: "Read" }, { value: "ask", label: "Ask" }]} />
          </div>
          <label className="field"><span>On</span>
            <Select value={scope} onChange={(e) => setScope(e.target.value)}>
              <option value={a.local}>{a.name}</option>
              <option value="*">all my shared agents</option>
            </Select>
          </label>
          <label className="field"><span>For</span>
            <Select value={hours} onChange={(e) => setHours(e.target.value)}>
              {HOURS.map((h) => <option key={h.v} value={h.v}>{h.label}</option>)}
            </Select>
          </label>
          <div className="field"><span aria-hidden="true">&nbsp;</span><Button type="submit" icon={<Plus size={15} />}>Grant</Button></div>
        </form>
      ) : <p className="t-fine">You no longer share a team or trust each other, so a grant would not apply.</p>}
    </motion.div>
  );
}
