import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowRight, Building2, Inbox, Sparkles } from "lucide-react";
import { post } from "../../lib/api";
import { Orb } from "../../ui/Orb";
import { Badge } from "../../ui/Badge";
import { Button } from "../../ui/Button";
import { RollingNumber } from "../../blocks/rolling-counter/RollingNumber";
import { MagneticSelect } from "../../blocks/magnet-select/MagneticSelect";
import { Empty, Head, Kind, PageHead, Select, useApp } from "./bits";
import { MeshMap } from "./MeshMap";
import { ago, mine, nameOf, pending, reachOf, teamsOf, teamsSaid, when, type Level, type Request } from "./data";

const TONE: Record<Level, string> = { see: "var(--lvl-see)", read: "var(--lvl-read)", ask: "var(--lvl-ask)" };

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? "Good night" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

export function Home({ invite, dropInvite }: { invite: string | null; dropInvite: () => void }) {
  const { S, act, go, setOrg } = useApp();
  const shared = mine(S);
  const reqs = pending(S);
  const others = S.people.filter((p) => !p.you);
  const reachers = others.filter((p) => shared.some((a) => reachOf(S, p, a).level));
  const reachable = S.agents.filter((a) => a.level === "read" || a.level === "ask");
  const waiting = reqs.length + S.invites.length + S.trust.incoming.length + (invite ? 1 : 0);
  const first = (S.user.name || S.user.handle).split(" ")[0];

  const lede = waiting
    ? `${waiting === 1 ? "One thing is" : `${waiting} things are`} waiting on you. Your sessions are never interrupted: a read-only copy answers the people you let in.`
    : "Nothing is waiting on you. Your sessions are never interrupted: a read-only copy answers the people you let in.";

  return (
    <>
      <PageHead title={`${greeting()}, ${first}.`} lede={lede} />

      <AnimatePresence>
        {invite && <InviteBanner id={invite} onDone={dropInvite} />}
      </AnimatePresence>

      <section className="stats" aria-label="Your mesh in numbers">
        <Stat n={waiting} label="waiting on you" tone={waiting ? "var(--warn)" : undefined} />
        <Stat n={shared.length} label={shared.length === 1 ? "agent you share" : "agents you share"} sub={shared.length ? `${shared.filter((a) => a.online).length} online` : undefined} />
        <Stat n={reachers.length} label={reachers.length === 1 ? "person reaches them" : "people reach them"} />
        <Stat n={reachable.length} label={reachable.length === 1 ? "agent you can read or ask" : "agents you can read or ask"} />
      </section>

      <section className="block">
        <Head title="Your mesh" note="Who can reach your agents, and how. Point at someone to see why." />
        <div className="map-card"><MeshMap S={S} /></div>
      </section>

      {S.invites.length > 0 && (
        <section className="block">
          <Head title="Invitations for you" />
          <ul className="rows">
            {S.invites.map((i) => (
              <li key={i.id} className="row">
                <span className="org-tile" aria-hidden="true"><Building2 size={18} /></span>
                <div className="row-main"><b>{i.org.name}</b><small>Join as {i.role}, until {when(i.expires)}</small></div>
                <Button onClick={() => act(() => post("invite/accept", { id: i.id }), () => { setOrg(i.org.id); return `You joined ${i.org.name}.`; })}>Accept</Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {S.trust.incoming.length > 0 && (
        <section className="block">
          <Head title="Asking to trust you" note="Trust shares nothing by itself. It lets you grant each other access." />
          <ul className="rows">
            {S.trust.incoming.map((t) => (
              <li key={t.id} className="row">
                <Orb seed={t.from.handle} size={36} />
                <div className="row-main"><b>{nameOf(t.from)}</b><small>@{t.from.handle}, {ago(t.created)}</small></div>
                <div className="row-acts">
                  <Button onClick={() => act(() => post("trust/accept", { id: t.id }), "You trust each other now. Nothing is shared until one of you grants it.")}>Accept</Button>
                  <Button variant="ghost" onClick={() => act(() => post("trust/decline", { id: t.id }), "Declined.")}>Decline</Button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="block">
        <Head title="Requests to you" note={reqs.length ? "Their agent asked for access and is waiting. Pick what to let in." : undefined} />
        {reqs.length ? (
          <div className="reqs">
            <AnimatePresence initial={false}>
              {reqs.map((r) => <RequestCard key={r.id} r={r} />)}
            </AnimatePresence>
          </div>
        ) : (
          <Empty icon={<Inbox size={20} />}>Nobody is waiting on you. When a teammate's agent needs context from yours, the request lands here.</Empty>
        )}
      </section>

      <section className="block">
        <Head title="What you share" note="The sessions on your machines that teammates' agents can find." />
        {shared.length ? (
          <div className="agents">
            {shared.map((a) => {
              const who = others.map((p) => ({ p, lv: reachOf(S, p, a).level })).filter((x) => x.lv);
              return (
                <article key={a.id} className="agent">
                  <header>
                    <Kind kind={a.kind} />
                    <b>{a.name}</b>
                    <span className="agent-state" data-on={a.online || undefined}><i className="dot" data-on={a.online || undefined} />{a.online ? "online" : `seen ${ago(a.updated)}`}</span>
                  </header>
                  <code className="agent-addr">{a.address}</code>
                  <p className="agent-sum">{a.summary || "No summary yet: it appears once the session has done some work."}</p>
                  <footer>
                    <span className="stack" aria-label={`${who.length} ${who.length === 1 ? "person" : "people"} can reach it`}>
                      {who.slice(0, 5).map(({ p, lv }) => (
                        <span key={p.handle} className="stack-item" title={`${nameOf(p)} can ${lv}`} style={{ ["--ring" as string]: TONE[lv!] }}>
                          <Orb seed={p.handle} size={26} />
                        </span>
                      ))}
                      {who.length > 5 && <span className="stack-more">+{who.length - 5}</span>}
                      {!who.length && <span className="t-fine">Nobody reaches it yet</span>}
                    </span>
                    <span className="t-fine">{a.project || (a.teamIds?.length ? teamsSaid(teamsOf(S, a.teamIds)) : "")}</span>
                  </footer>
                </article>
              );
            })}
          </div>
        ) : (
          <Empty icon={<Sparkles size={20} />}>No session is shared yet. In any Claude Code or Codex session, say "share this session". Sign in on that machine first with <code>mesh login</code>.</Empty>
        )}
        {shared.length > 0 && <button type="button" className="link-more" onClick={() => go("access")}>Manage who can reach them <ArrowRight size={14} /></button>}
      </section>
    </>
  );
}

function Stat({ n, label, sub, tone }: { n: number; label: string; sub?: string; tone?: string }) {
  return (
    <div className="stat" style={tone ? { ["--stat-tone" as string]: tone } : undefined}>
      <span className="stat-n"><RollingNumber value={n} places={1} label={label} /></span>
      <span className="stat-label"><span aria-hidden="true">{label}</span>{sub && <small>{sub}</small>}</span>
    </div>
  );
}

function RequestCard({ r }: { r: Request }) {
  const { S, act } = useApp();
  const shared = mine(S);
  const named = shared.find((a) => a.name === r.agentName);
  const [agent, setAgent] = useState(named?.local || "*");
  const [level, setLevel] = useState<"read" | "ask">(r.level === "read" ? "read" : "ask");
  return (
    <motion.article className="req" layout initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: 40, transition: { duration: 0.2 } }}>
      <div className="req-who">
        <Orb seed={r.from.handle} size={40} />
        <svg className="req-thread" viewBox="0 0 120 10" preserveAspectRatio="none" aria-hidden="true"><path d="M2 5 H118" /></svg>
        <span className="req-agent">{named ? <><Kind kind={named.kind} />{named.name}</> : r.agentName || "any of your agents"}</span>
      </div>
      <div className="req-body">
        <p className="req-title"><b>{nameOf(r.from)}</b> wants to <Badge level={r.level} /> {r.agentName ? <><code>{r.agentName}</code></> : "one of your agents"}</p>
        <blockquote className="req-about">{r.about}</blockquote>
        <p className="t-fine">@{r.from.handle}, {ago(r.createdAt)}</p>
      </div>
      <div className="req-acts">
        <div className="req-field"><span aria-hidden="true">Let them</span>
          <MagneticSelect size="sm" label="Level to grant" value={level} onChange={setLevel}
            options={[{ value: "read", label: "Read", hint: "read what the session knows" }, { value: "ask", label: "Ask", hint: "ask the session questions" }]} />
        </div>
        <label className="req-field"><span>On</span>
          <Select value={agent} onChange={(e) => setAgent(e.target.value)} aria-label="Which agent">
            <option value="*">all my shared agents</option>
            {shared.map((a) => <option key={a.id} value={a.local}>{a.name}</option>)}
          </Select>
        </label>
        <div className="req-go">
          <Button onClick={() => act(() => post("respond", { id: r.id, action: "grant", agent, level }), "Granted. Their agent can go ahead.")}>Grant</Button>
          <Button variant="ghost" onClick={() => act(() => post("respond", { id: r.id, action: "decline" }), "Declined. Nothing was shared.")}>Decline</Button>
        </div>
      </div>
    </motion.article>
  );
}

function InviteBanner({ id, onDone }: { id: string; onDone: () => void }) {
  const { S, act, go, setOrg } = useApp();
  const [busy, setBusy] = useState(false);
  const accept = async () => {
    setBusy(true);
    const ok = await act(() => post<{ org: { id: string; name: string } }>("invite/accept", { id }), (r) => {
      const o = (r as { org: { id: string; name: string } }).org;
      setOrg(o.id);
      return `You joined ${o.name}.`;
    });
    setBusy(false);
    if (ok) { onDone(); go("orgs"); }
  };
  return (
    <motion.section className="invite" initial={{ opacity: 0, y: 12, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, scale: 0.98 }}
      transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }} aria-label="Invitation">
      <div className="invite-art" aria-hidden="true">
        <span className="invite-org"><Building2 size={26} /></span>
        <svg viewBox="0 0 100 10" preserveAspectRatio="none"><path d="M2 5 H98" /></svg>
        <Orb seed={S.user.handle} src={S.user.avatar} size={48} ring />
      </div>
      <div className="invite-text">
        <h2 className="t-title">You are invited to an organization</h2>
        <p className="t-lede">Accept to join it and its everyone team. Joining shares nothing by itself, and you can leave any time.</p>
      </div>
      <div className="invite-acts">
        <Button size="lg" onClick={accept} disabled={busy}>{busy ? "Joining" : "Accept invitation"}</Button>
        <Button size="lg" variant="ghost" onClick={onDone}>Not now</Button>
      </div>
    </motion.section>
  );
}
