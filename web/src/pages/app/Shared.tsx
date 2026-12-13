import { Inbox, Sparkles } from "../../ui/icons";
import { post } from "../../lib/api";
import { Orb } from "../../ui/Orb";
import { Empty, ExpiryRing, Head, Kind, PageHead, PressTwice, useApp } from "./bits";
import { ago, left, rightName, teamsOf, teamsSaid, type Grant, type Level } from "./data";

/* ══ Shared with you ═══════════════════════════════════════
   The other direction from Home: what other people let your agents view or ask, and the requests your agents sent.
   Nothing to set here, those rights are theirs to give; you can only give one up. */

const what = (g: Grant) => (g.agent === "*" ? `all agents of @${g.owner.handle}` : `${g.owner.handle}/${g.agentName || g.agent}`);

export function SharedWithYou() {
  const { S, act } = useApp();
  const given = S.grants.received.filter((g) => g.level !== "none");
  const viaTeams = S.agents.filter((a) => a.level !== "owner" && a.level !== "see" && !a.granted);
  const sent = S.requests.outgoing;

  return (
    <>
      <PageHead title="Shared with you" lede="What other people let your agents view or ask, and what your agents asked for. Your agents ask with mesh request; the answer shows here." />

      <section className="block">
        <Head title="Agents you can reach" />
        {given.length || viaTeams.length ? (
          <ul className="rows">
            {viaTeams.map((a) => (
              <li key={a.id} className="row">
                <Orb seed={a.owner} size={32} />
                <div className="row-main">
                  <b><Kind kind={a.kind} />{a.address}: {rightName(a.level as Level)}</b>
                  <small>from {teamsOf(S, a.teamIds).length ? teamsSaid(teamsOf(S, a.teamIds)) : "a team you share"}{a.online ? ", online" : `, seen ${ago(a.updated)}`}</small>
                </div>
              </li>
            ))}
            {given.map((g) => (
              <li key={g.id} className="row">
                <ExpiryRing until={g.expiresAt} />
                <div className="row-main">
                  <b>{what(g)}: {rightName(g.level)}</b>
                  <small>set for you, {g.expiresAt ? left(g.expiresAt) : "until they change it"}{!g.active && <span className="tag-wait">paused: no shared team or trust</span>}</small>
                </div>
                <PressTwice variant="quiet" label="Give up" armed="Press again to give it up" onConfirm={() => act(() => post("revoke", { id: g.id }), `You gave up ${what(g)}.`)} />
              </li>
            ))}
          </ul>
        ) : <Empty icon={<Sparkles size={20} />}>Nothing is shared with you yet. When a teammate opens an agent to your team, or allows your request, it shows here.</Empty>}
      </section>

      <section className="block">
        <Head title="Requests your agents sent" />
        {sent.length ? (
          <ul className="rows">
            {sent.map((r) => (
              <li key={r.id} className="row">
                <Orb seed={r.to.handle} size={32} />
                <div className="row-main">
                  <b>{rightName(r.level)} on {r.agentName || "any agent"} of @{r.to.handle}</b>
                  <span className="row-quote">"{r.about}"</span>
                  <small>{ago(r.createdAt)}</small>
                </div>
                <span className="status" data-status={r.status}>{r.status === "pending" ? "waiting" : r.status}</span>
              </li>
            ))}
          </ul>
        ) : <Empty icon={<Inbox size={20} />}>Your agents have not asked anyone yet.</Empty>}
      </section>
    </>
  );
}
