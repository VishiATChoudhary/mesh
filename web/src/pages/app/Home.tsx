import { useState } from "react";
import { AnimatePresence, LayoutGroup, motion } from "framer-motion";
import { Building2, Check, Copy, Inbox, LayoutGrid, Sparkles, Table2 } from "../../ui/icons";
import { post } from "../../lib/api";
import { Orb } from "../../ui/Orb";
import { Button } from "../../ui/Button";
import { Empty, Head, Kind, PageHead, Select, useApp } from "./bits";
import { SlideConfirm } from "../../blocks/slide-confirm/SlideConfirm";
import { PersonSeg, Picker, RemoveX, Stack, TeamSeg, WhoMark, ease, useLater, type Option, type Who } from "./Share";
import "./share.css";
import { fromWhere, rightOf, useSetRight } from "./Rights";
import { AccessTable } from "./Table";
import { setupPrompt } from "../../lib/prompt";
import { ago, mine, nameOf, pending, teamsOf, when, type Agent, type Person, type Request, type Team } from "./data";

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? "Good night" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

export function Home({ invite, dropInvite }: { invite: string | null; dropInvite: () => void }) {
  const { S, act, setOrg } = useApp();
  const shared = mine(S);
  const reqs = pending(S);
  const waiting = reqs.length + S.invites.length + S.trust.incoming.length + (invite ? 1 : 0);
  const first = (S.user.name || S.user.handle).split(" ")[0];
  const org = S.orgs.find((o) => S.teams.some((t) => t.org === o.id));
  const [view, setView] = useState<"panels" | "table">(() => (localStorage.getItem("mesh-view") === "table" ? "table" : "panels"));
  const [openId, setOpenId] = useState<string | null>(null);
  const pick = (v: "panels" | "table") => { setView(v); localStorage.setItem("mesh-view", v); };

  const lede = waiting
    ? `${waiting === 1 ? "One thing is" : `${waiting} things are`} waiting on you. Your sessions are never interrupted: a read-only copy answers the people you let in.`
    : "Nothing is waiting on you. Your sessions are never interrupted: a read-only copy answers the people you let in.";

  return (
    <>
      <PageHead title={`${greeting()}, ${first}.`} lede={<>{lede} <b>Can view</b>: their agent reads what yours has worked on. <b>Can ask</b>: their agent questions a read-only copy of yours, on your usage.</>} />

      <AnimatePresence>
        {invite && <InviteBanner id={invite} onDone={dropInvite} />}
      </AnimatePresence>

      <section className="block">
        <Head title="Shared by you" note={org && S.orgs.length > 1 ? `Your agents on teams in ${org.name}. What you set for one person wins over their team's setting.` : "Who can view or ask each one. What you set for one person wins over their team's setting."}>
          {shared.length > 0 && (
            <div className="view-seg" role="group" aria-label="View">
              <button type="button" aria-pressed={view === "panels"} onClick={() => pick("panels")}><LayoutGrid size={14} aria-hidden="true" />By agent</button>
              <button type="button" aria-pressed={view === "table"} onClick={() => pick("table")}><Table2 size={14} aria-hidden="true" />Table</button>
            </div>
          )}
        </Head>
        {shared.length ? (
          view === "table" ? <AccessTable /> : (
            <LayoutGroup>
              <motion.div layout className="panels sp-grid">
                <AnimatePresence>
                  {shared.map((a) => <AgentPanel key={a.id} a={a} open={openId === a.id} toggle={() => setOpenId(openId === a.id ? null : a.id)} />)}
                </AnimatePresence>
              </motion.div>
            </LayoutGroup>
          )
        ) : (
          <div className="empty first-share">
            <span className="empty-icon"><Sparkles size={20} /></span>
            <p>No session is shared {S.orgs.length > 1 ? "here " : ""}yet. Paste the setup prompt into Claude Code, Codex, Cursor or any agent you use: it installs Mesh, signs in and shares its session. Already set up? Say "share this session" in any agent.</p>
            <CopyPrompt />
          </div>
        )}
      </section>

      <section className="block">
        <Head title="Asking for access" note={reqs.length ? "Their agent asked and is waiting. Nothing is shared until you allow it." : undefined} />
        {reqs.length ? (
          <ul className="rows">
            <AnimatePresence initial={false}>
              {reqs.map((r) => <RequestRow key={r.id} r={r} />)}
            </AnimatePresence>
          </ul>
        ) : (
          <Empty icon={<Inbox size={20} />}>Nobody is waiting on you. When a teammate's agent needs context from yours, the request lands here.</Empty>
        )}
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
          <Head title="Asking to trust you" note="Trust shares nothing by itself. It lets you give each other access." />
          <ul className="rows">
            {S.trust.incoming.map((t) => (
              <li key={t.id} className="row">
                <Orb seed={t.from.handle} size={36} />
                <div className="row-main"><b>{nameOf(t.from)}</b><small>@{t.from.handle}, {ago(t.created)}</small></div>
                <div className="row-acts">
                  <Button onClick={() => act(() => post("trust/accept", { id: t.id }), "You trust each other now. Nothing is shared until one of you allows it.")}>Accept</Button>
                  <Button variant="ghost" onClick={() => act(() => post("trust/decline", { id: t.id }), "Declined.")}>Decline</Button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

/* one shared agent as a panel: closed, it says who is in and how much in one line; open, it widens and lists each
   team, org and person with the slider, an × to take them off, the picker to add more and the slide to stop sharing */
function AgentPanel({ a, open, toggle }: { a: Agent; open: boolean; toggle: () => void }) {
  const { S, act } = useApp();
  const set = useSetRight();
  const { gone, later } = useLater();
  const others = S.people.filter((p) => !p.you);
  const teams = teamsOf(S, a.teamIds).filter((t) => !gone.has(`t:${t.id}`));
  const orgName = (t: Team) => S.orgs.find((o) => o.id === t.org)?.name || "the organization";
  const whoOf = (t: Team): Who => (t.everyone ? { kind: "org", t, org: orgName(t) } : { kind: "team", t });
  const label = (t: Team) => (t.everyone ? `Everyone at ${orgName(t)}` : t.name);
  const count = (t: Team) => 1 + others.filter((p) => (p.teamIds || []).includes(t.id)).length;
  const rows = others.map((p) => ({ p, ...rightOf(S, p, a) })).filter((x) => !gone.has(`p:${x.p.handle}`) && (x.own || x.now !== "none"));
  const via = (p: Person) => teams.filter((t) => !t.everyone && (p.teamIds || []).includes(t.id) && S.open[t.id]).map((t) => t.name)[0];

  const asks = rows.filter((x) => x.now === "ask").length, views = rows.filter((x) => x.now === "read").length;
  const sum = [asks && `${asks} can ask`, views && `${views} can view`].filter(Boolean).join(" · ") || "Only you so far";
  const stack = [...teams.map((t) => ({ key: t.id, node: <WhoMark w={whoOf(t)} size={24} /> })), ...rows.map((x) => ({ key: x.p.handle, node: <Orb seed={x.p.handle} size={24} /> }))];

  const options: Record<"person" | "team" | "org", Option[]> = {
    person: others.filter((p) => (p.teamIds || []).length || p.trusted).map((p) => ({ key: p.handle, w: { kind: "person", p }, name: nameOf(p), meta: p.teams[0] || (p.trusted ? "trusted" : ""), added: rows.some((x) => x.p.handle === p.handle) })),
    team: S.teams.filter((t) => !t.everyone).map((t) => ({ key: t.id, w: { kind: "team", t }, name: t.name, meta: `${count(t)} people`, added: teams.some((x) => x.id === t.id) })),
    org: S.teams.filter((t) => t.everyone).map((t) => ({ key: t.id, w: { kind: "org", t, org: orgName(t) }, name: `Everyone at ${orgName(t)}`, meta: `${count(t)} people`, added: teams.some((x) => x.id === t.id) })),
  };
  const add = (o: Option, level: "read" | "ask") => {
    if (o.w.kind === "person") return set(o.w.p, a, level);
    const t = o.w.t;
    return act(() => post("share/team", { agent: a.id, team: t.id, level }), `${o.name} ${level === "read" ? "can view" : "can ask"} ${a.name} now.`);
  };

  return (
    <motion.article layout className="panel sp" data-open={open || undefined} onClick={() => !open && toggle()}
      transition={{ layout: { duration: 0.45, ease } }} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.96, filter: "blur(4px)" }}>
      <motion.header layout="position" className="panel-head">
        <Kind kind={a.kind} />
        <span onClick={(e) => open && e.stopPropagation()}><AgentName a={a} /></span>
        <span className="agent-state" data-on={a.online || undefined}><i className="dot" data-on={a.online || undefined} />{a.online ? "online" : `seen ${ago(a.updated)}`}</span>
        {open && <RemoveX label="Close" onClick={toggle} />}
      </motion.header>
      <motion.p layout="position" className="panel-sum">{a.summary || "No summary yet: it appears once the session has done some work."}</motion.p>

      <AnimatePresence initial={false} mode="popLayout">
        {!open ? (
          <motion.div key="sum" className="sp-sum" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.1 } }}>
            <Stack items={stack} /><span>{sum}</span>
          </motion.div>
        ) : (
          <motion.div key="body" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.4, ease }}>
            <ul className="panel-list">
              <AnimatePresence initial={false}>
                {teams.map((t, i) => (
                  <motion.li key={t.id} layout className="panel-row sp-row" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0, transition: { delay: 0.05 + i * 0.04 } }} exit={{ opacity: 0, height: 0, paddingTop: 0, paddingBottom: 0, minHeight: 0 }}>
                    <WhoMark w={whoOf(t)} />
                    <span className="panel-who"><b>{label(t)}</b><small>{count(t)} people</small></span>
                    <TeamSeg team={t} label={label(t)} />
                    <RemoveX label={`Take ${label(t)} off ${a.name}`} onClick={() => later(`t:${t.id}`, `${label(t)} is off ${a.name}.`, () => post("share/drop", { agent: a.id, team: t.id }))} />
                  </motion.li>
                ))}
                {rows.map(({ p, own }, i) => (
                  <motion.li key={p.handle} layout className="panel-row sp-row" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0, transition: { delay: 0.05 + (teams.length + i) * 0.04 } }} exit={{ opacity: 0, height: 0, paddingTop: 0, paddingBottom: 0, minHeight: 0 }}>
                    <Orb seed={p.handle} size={28} />
                    <span className="panel-who"><b>{nameOf(p)}{own && via(p) && <span className="via">also via {via(p)}</span>}</b><small>{fromWhere(S, p, a) || p.teams[0] || ""}</small></span>
                    <PersonSeg p={p} a={a} />
                    {own ? <RemoveX label={`Take ${nameOf(p)} off ${a.name}`} onClick={() => later(`p:${p.handle}`, `${nameOf(p)} is off ${a.name}.`, () => post("revoke", { id: own.id }))} /> : <span className="rm-x-gap" />}
                  </motion.li>
                ))}
              </AnimatePresence>
            </ul>
            <footer className="panel-foot sp-foot">
              <Picker options={options} onPick={add} />
              <div className="danger-slide sp-stop">
                <SlideConfirm label="Slide to stop sharing" busyLabel="Stopping" doneLabel="Stopped"
                  onConfirm={() => act(() => post("unshare", { agent: a.id }), `${a.name} is no longer shared. Its machine keeps the session.`)} />
              </div>
            </footer>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.article>
  );
}

/* the setup prompt, for a person with nothing shared yet: the same words as on the landing page */
function CopyPrompt() {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(setupPrompt(location.origin)); } catch { /* no clipboard: the landing page has the same prompt */ }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2400);
  };
  return (
    <button type="button" className="copy-prompt" data-done={copied || undefined} onClick={copy}>
      <span className="copy-prompt-icon" aria-hidden="true"><Copy size={17} className="cp-a" /><Check size={17} className="cp-b" /></span>
      <span className="copy-prompt-text">
        <span className="cp-a"><b>Copy setup prompt</b></span>
        <span className="cp-b" aria-hidden={!copied}><b>Copied. Paste it into your agent</b></span>
      </span>
    </button>
  );
}

/* the session's name: its agent gave it two words on what it does; press it to give it your own, which then stays */
function AgentName({ a }: { a: Agent }) {
  const { act } = useApp();
  const [edit, setEdit] = useState(false);
  const [val, setVal] = useState(a.name);
  const tidy = (s: string) => s.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  const save = async () => {
    const name = tidy(val);
    setEdit(false);
    if (!name || name === a.name) return;
    await act(() => post("rename", { agent: a.id, name }), `Renamed to ${name}. Teammates reach it as ${name}@${a.owner}.`);
  };
  if (!edit) return <button type="button" className="panel-name" title="Rename" onClick={() => { setVal(a.name); setEdit(true); }}><b>{a.name}</b></button>;
  return (
    <input className="panel-name-input" value={val} autoFocus maxLength={40} aria-label="Name of this shared session" spellCheck={false}
      onChange={(e) => setVal(e.target.value)} onBlur={save}
      onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { setVal(a.name); setEdit(false); } }} />
  );
}

function RequestRow({ r }: { r: Request }) {
  const { S, act } = useApp();
  const shared = mine(S);
  const named = shared.find((a) => a.name === r.agentName);
  const [agent, setAgent] = useState(named?.local || "*");
  const [level, setLevel] = useState<"read" | "ask">(r.level === "read" ? "read" : "ask");
  return (
    <motion.li className="row req-row" layout="position" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.12 } }}>
      <Orb seed={r.from.handle} size={36} />
      <div className="row-main">
        <b>{nameOf(r.from)} <span className="req-wants">wants to {r.level === "read" ? "view" : "ask"}</span> {named ? named.name : r.agentName || "one of your agents"}</b>
        <span className="row-quote">"{r.about}"</span>
        <small>@{r.from.handle}, {ago(r.createdAt)}</small>
      </div>
      <div className="row-acts">
        <Select value={level} onChange={(e) => setLevel(e.target.value as "read" | "ask")} aria-label="What to allow">
          <option value="read">Can view</option>
          <option value="ask">Can ask</option>
        </Select>
        {!named && (
          <Select value={agent} onChange={(e) => setAgent(e.target.value)} aria-label="Which agent">
            <option value="*">all my agents</option>
            {shared.map((a) => <option key={a.id} value={a.local}>{a.name}</option>)}
          </Select>
        )}
        <Button onClick={() => act(() => post("respond", { id: r.id, action: "grant", agent, level }), "Allowed. Their agent can go ahead.")}>Allow</Button>
        <Button variant="ghost" onClick={() => act(() => post("respond", { id: r.id, action: "decline" }), "Declined. Nothing was shared.")}>Decline</Button>
      </div>
    </motion.li>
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
