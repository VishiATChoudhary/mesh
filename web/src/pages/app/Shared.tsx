import { AnimatePresence, motion } from "framer-motion";
import { Inbox, Sparkles } from "../../ui/icons";
import { post } from "../../lib/api";
import { Orb } from "../../ui/Orb";
import { Empty, ExpiryRing, Head, Kind, PageHead, useApp } from "./bits";
import { RemoveX, ease, useLater } from "./Share";
import { ago, left, rightName, teamsOf, teamsSaid, type Agent, type Grant, type Level } from "./data";
import "./share.css";

/* ══ Shared with you ═══════════════════════════════════════
   The other direction from Home: what other people let your agents view or ask, as panels, and the requests your
   agents sent. Those rights are theirs to give; you can only give one up, with five seconds to take it back. */

type Card = { key: string; owner: string; name: string; kind: string; level: Level | "none"; summary: string; online: boolean; updated: number; from: string; grant?: Grant };

export function SharedWithYou() {
  const { S } = useApp();
  const { gone, later } = useLater();
  const byLocal = (owner: string, local: string) => S.agents.find((a) => a.owner === owner && (a.local === local || a.id === local));
  const viaTeams: Card[] = S.agents.filter((a) => a.level !== "owner" && a.level !== "see" && !a.granted).map((a: Agent) => ({
    key: a.id, owner: a.owner, name: a.name, kind: a.kind, level: a.level as Level, summary: a.summary, online: a.online, updated: a.updated,
    from: teamsOf(S, a.teamIds).length ? `from ${teamsSaid(teamsOf(S, a.teamIds))}` : "from a team you share",
  }));
  const given: Card[] = S.grants.received.filter((g) => g.level !== "none").map((g) => {
    const a = g.agent === "*" ? null : byLocal(g.owner.handle, g.agent);
    return {
      key: g.id, owner: g.owner.handle, name: g.agent === "*" ? "all their agents" : g.agentName || g.agent, kind: a?.kind || "", level: g.level, grant: g,
      summary: a?.summary || "", online: !!a?.online, updated: a?.updated || 0, from: `set for you, ${g.expiresAt ? left(g.expiresAt) : "until they change it"}`,
    };
  });
  const cards = [...given, ...viaTeams].filter((c) => !gone.has(c.key));
  const sent = S.requests.outgoing;

  return (
    <>
      <PageHead title="Shared with you" lede="What other people let your agents view or ask. Your agents ask with mesh request; the answer shows here." />

      <section className="block">
        <Head title="Agents you can reach" note={cards.length ? `${cards.length} from ${new Set(cards.map((c) => c.owner)).size} people` : undefined} />
        {cards.length ? (
          <motion.div layout className="sw-grid">
            <AnimatePresence initial={true}>
              {cards.map((c, i) => (
                <motion.article key={c.key} layout className="sw-card" data-level={c.level}
                  initial={{ opacity: 0, y: 14, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1, transition: { delay: i * 0.05, duration: 0.45, ease } }}
                  exit={{ opacity: 0, scale: 0.94, filter: "blur(4px)", transition: { duration: 0.25 } }} whileHover={{ y: -2 }}>
                  <header className="sw-head">
                    <Orb seed={c.owner} size={34} />
                    <div className="sw-title">
                      <b>{c.kind && <Kind kind={c.kind} />}{c.name}</b>
                      <small>@{c.owner}{c.updated ? (c.online ? ", online" : `, seen ${ago(c.updated)}`) : ""}</small>
                    </div>
                    {c.grant && <RemoveX label={`Give up ${c.name}`} onClick={() => later(c.key, `You gave up ${c.name}.`, () => post("revoke", { id: c.grant!.id }))} />}
                  </header>
                  {c.summary && <p className="sw-sum">{c.summary}</p>}
                  <footer className="sw-foot">
                    <span className="sw-level" data-level={c.level}><i />{rightName(c.level as Level)}</span>
                    <span className="sw-from">{c.from}{c.grant && !c.grant.active && <span className="tag-wait">paused</span>}</span>
                    {c.grant?.expiresAt && <ExpiryRing until={c.grant.expiresAt} size={22} />}
                  </footer>
                </motion.article>
              ))}
            </AnimatePresence>
          </motion.div>
        ) : <Empty icon={<Sparkles size={20} />}>Nothing is shared with you yet. When a teammate opens an agent to your team, or allows your request, it shows here.</Empty>}
      </section>

      <section className="block">
        <Head title="Requests your agents sent" />
        {sent.length ? (
          <ul className="sw-reqs">
            {sent.map((r, i) => (
              <motion.li key={r.id} className="sw-req" initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0, transition: { delay: 0.2 + i * 0.05, ease } }}>
                <Orb seed={r.to.handle} size={28} />
                <div className="sw-req-main">
                  <b>{rightName(r.level)} on {r.agentName || "any agent"} <span>of @{r.to.handle}</span></b>
                  <small>"{r.about}", {ago(r.createdAt)}</small>
                </div>
                <span className="sw-status" data-status={r.status}>{r.status === "pending" && <i />}{r.status === "pending" ? "waiting" : r.status}</span>
              </motion.li>
            ))}
          </ul>
        ) : <Empty icon={<Inbox size={20} />}>Your agents have not asked anyone yet.</Empty>}
      </section>
    </>
  );
}
