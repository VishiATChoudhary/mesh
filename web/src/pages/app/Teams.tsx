import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronDown, Plus, UsersRound } from "lucide-react";
import { post } from "../../lib/api";
import { Orb } from "../../ui/Orb";
import { Button } from "../../ui/Button";
import { LiquidLevel, type Stop } from "../../blocks/liq-toggle/LiquidLevel";
import { Empty, Head, PageHead, PressTwice, Select, oops, useApp } from "./bits";
import { mine, nameOf, type OrgMember, type Team, type TeamMember } from "./data";

export type OpenLevel = "off" | "read" | "ask";
export const OPEN_STOPS: Stop<OpenLevel>[] = [
  { value: "off", label: "Off", tone: "var(--raised)", ink: "var(--ink)" },
  { value: "read", label: "Read", tone: "var(--lvl-read)" },
  { value: "ask", label: "Ask", tone: "var(--lvl-ask)" },
];

/* standing access for one team, set at once; the hub's answer is the truth, so a failure snaps back on reload */
export function OpenSwitch({ team }: { team: Team }) {
  const { S, act } = useApp();
  const now: OpenLevel = S.open[team.id] || "off";
  const [shown, setShown] = useState<OpenLevel>(now);
  const [busy, setBusy] = useState(false);
  useEffect(() => setShown(now), [now]);
  const set = async (level: OpenLevel) => {
    setShown(level); setBusy(true);
    const ok = await act(() => post("open", { set: true, team: team.id, level }),
      level === "off" ? `${team.name} is closed again. Grants you gave still apply.` : `${team.name} is open to ${level}. Everyone on it can ${level} your shared agents.`);
    if (!ok) setShown(now);
    setBusy(false);
  };
  return <LiquidLevel label={`Standing access for everyone on ${team.name}`} stops={OPEN_STOPS} value={shown} onChange={set} disabled={busy} />;
}

export function Teams() {
  const { S, act } = useApp();
  const [members, setMembers] = useState<Record<string, TeamMember[]>>({});
  const [open, setOpen] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [org, setOrg] = useState(S.orgs[0]?.id || "");

  /* every team's members, for the stacks; read again with the rest of the page */
  useEffect(() => {
    let live = true;
    Promise.all(S.teams.map((t) => post<{ members: TeamMember[] }>("team/members", { team: t.id }).then((r) => [t.id, r.members] as const).catch(() => [t.id, []] as const)))
      .then((all) => { if (live) setMembers(Object.fromEntries(all)); });
    return () => { live = false; };
  }, [S]);

  if (!S.orgs.length) {
    return (
      <>
        <PageHead title="Teams" lede="Smaller groups inside an organization." />
        <Empty icon={<UsersRound size={20} />}>Teams live in an organization. Create or join one under Organizations first.</Empty>
      </>
    );
  }

  const create = () => {
    const n = name.trim();
    if (!n) return oops(new Error("Name the team."));
    act(() => post<{ team: { id: string; name: string } }>("team/create", { org: org || S.orgs[0].id, name: n }), (r) => {
      const t = (r as { team: { id: string; name: string } }).team;
      setName(""); setOpen(t.id);
      return `${t.name} is ready.`;
    });
  };

  return (
    <>
      <PageHead title="Teams" lede="Smaller groups inside an organization. Your shared sessions show by name on your teams, and you can open a team to read or ask all of them." />
      {S.orgs.map((o) => {
        const list = S.teams.filter((t) => t.org === o.id).sort((a, b) => Number(b.everyone) - Number(a.everyone) || a.name.localeCompare(b.name));
        return (
          <section key={o.id} className="block">
            {S.orgs.length > 1 && <Head title={o.name} />}
            {list.length ? (
              <div className="teams">
                {list.map((t) => <TeamCard key={t.id} t={t} members={members[t.id]} open={open === t.id} toggle={() => setOpen(open === t.id ? null : t.id)} />)}
              </div>
            ) : <Empty>No teams yet.</Empty>}
          </section>
        );
      })}
      <section className="block">
        <Head title="New team" />
        <form className="inline-form" onSubmit={(e) => { e.preventDefault(); create(); }}>
          {S.orgs.length > 1 && (
            <Select value={org} onChange={(e) => setOrg(e.target.value)} aria-label="Organization">
              {S.orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </Select>
          )}
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Payments" aria-label="Team name" />
          <Button type="submit" icon={<Plus size={16} />}>Create team</Button>
        </form>
      </section>
    </>
  );
}

function TeamCard({ t, members, open, toggle }: { t: Team; members?: TeamMember[]; open: boolean; toggle: () => void }) {
  const { S, act } = useApp();
  const ours = mine(S).filter((a) => a.teams.includes(t.name));
  const [orgPeople, setOrgPeople] = useState<OrgMember[] | null>(null);
  const [add, setAdd] = useState("");
  useEffect(() => {
    if (!open || !t.admin || t.everyone) return;
    post<{ members: OrgMember[] }>("org/members", { org: t.org }).then((r) => setOrgPeople(r.members)).catch(() => setOrgPeople([]));
  }, [open, t.admin, t.everyone, t.org, S]);
  const on = new Set((members || []).map((m) => m.user));
  const addable = (orgPeople || []).filter((m) => !on.has(m.user));
  useEffect(() => { if (addable.length && !addable.some((m) => m.user === add)) setAdd(addable[0].user); }, [addable.map((m) => m.user).join()]);
  const panel = `team-${t.id}`;

  return (
    <motion.article layout="position" className="team" data-open={open || undefined}>
      <div className="team-top">
        <div className="team-id">
          <h3 className="team-name">{t.everyone ? "Everyone" : t.name}</h3>
          <p className="t-fine">{t.everyone ? "The whole organization" : `${members ? members.length : "..."} ${members?.length === 1 ? "person" : "people"}`}{t.admin && !t.everyone ? ", you manage it" : ""}</p>
        </div>
        <button type="button" className="stack stack-btn" aria-expanded={open} aria-controls={panel} onClick={toggle} aria-label={`${open ? "Hide" : "Show"} the members of ${t.name}`}>
          {(members || []).slice(0, 6).map((m) => <span key={m.user} className="stack-item"><Orb seed={m.handle} size={30} ring={m.you} /></span>)}
          {(members?.length || 0) > 6 && <span className="stack-more">+{members!.length - 6}</span>}
          <ChevronDown size={16} className="stack-chev" aria-hidden="true" />
        </button>
      </div>

      <div className="team-open">
        <div>
          <b>Everyone on it can</b>
          <p className="t-fine">{ours.length ? `${ours.length === 1 ? "your agent" : `all ${ours.length} of your agents`} on it (${ours.map((a) => a.name).join(", ")})` : "your shared agents, once you share one on this team"}</p>
        </div>
        <OpenSwitch team={t} />
      </div>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div id={panel} className="team-panel" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}>
            <ul className="rows rows-flat">
              {(members || []).map((m) => (
                <li key={m.user} className="row">
                  <Orb seed={m.handle} size={30} ring={m.you} />
                  <div className="row-main"><b>{nameOf(m)}{m.you && <span className="you">you</span>}</b><small>@{m.handle}{m.admin ? ", team admin" : ""}</small></div>
                  {t.admin && !t.everyone && !m.you && (
                    <PressTwice label="Remove" armed={`Take @${m.handle} off?`} onConfirm={() => act(() => post("team/remove", { team: t.id, user: m.user }), `@${m.handle} is off ${t.name}.`)} />
                  )}
                </li>
              ))}
            </ul>
            {t.admin && !t.everyone && orgPeople && (
              addable.length ? (
                <form className="inline-form" onSubmit={(e) => { e.preventDefault(); if (add) act(() => post("team/add", { team: t.id, user: add }), `Added to ${t.name}.`); }}>
                  <Select value={add} onChange={(e) => setAdd(e.target.value)} aria-label="Person to add">
                    {addable.map((m) => <option key={m.user} value={m.user}>{nameOf(m)} (@{m.handle})</option>)}
                  </Select>
                  <Button type="submit" variant="secondary" icon={<Plus size={16} />}>Add to team</Button>
                </form>
              ) : <p className="t-fine">Everyone in the organization is on this team.</p>
            )}
            {!t.everyone && (
              <div className="team-leave">
                <PressTwice label={`Leave ${t.name}`} armed={`Press again to leave ${t.name}`} onConfirm={() => act(() => post("team/leave", { team: t.id }), `You left ${t.name}.`)} />
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </motion.article>
  );
}
