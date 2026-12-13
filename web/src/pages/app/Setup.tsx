import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, X } from "lucide-react";
import { Button } from "../../ui/Button";
import { CopyField, useApp } from "./bits";

/* ══ Getting set up ════════════════════════════════════════
   A first-run checklist on Shared by you. Sharing needs the browser and a terminal in turn, so each step says which
   one, and ticks itself off as the hub sees it happen (the dashboard looks again every 20 seconds). It goes away once
   everything is done, or when you hide it. */

const HIDE = "mesh-setup-hidden";

export function Setup() {
  const { S, go } = useApp();
  const [hidden, setHidden] = useState(() => localStorage.getItem(HIDE) === "1");
  const hub = location.origin;

  const steps = [
    {
      id: "org", done: S.orgs.length > 0, title: "Join or create your organization", where: "here",
      body: <>Your company or group. Everyone in it shares one team, and you can make smaller ones. Got an invite link? Open it instead.</>,
      act: <Button variant="secondary" onClick={() => go("orgs")}>Open Organizations</Button>,
    },
    {
      id: "cli", done: S.tokens.length > 0, title: "Install Mesh and sign in a terminal", where: "in a terminal",
      body: <>Needs Node.js 22.13 or newer, on macOS or Linux. The second command shows a code; confirm it on the page it opens.</>,
      act: <div className="setup-cmds"><CopyField value={`curl -fsSL ${hub}/install.sh | sh`} label="the install command" /><CopyField value="mesh login" label="the sign-in command" /></div>,
    },
    {
      id: "share", done: S.agents.some((a) => a.level === "owner"), title: "Share a session", where: "in Claude Code or Codex",
      body: <>In a session you are working in, say <b>"share this session"</b>. It shows up here by name. Your session keeps working: teammates are answered by a read-only copy.</>,
      act: null,
    },
    {
      id: "team", done: S.people.some((p) => !p.you && (p.teamIds || []).length > 0), title: "Bring in your team", where: "here",
      body: <>Invite teammates to your organization by email or GitHub handle, or verify your email domain so they join on their own.</>,
      act: <Button variant="secondary" onClick={() => go("orgs")}>Invite people</Button>,
    },
    {
      id: "let", done: Object.values(S.open).some(Boolean) || S.grants.given.some((g) => g.level !== "none"), title: "Let them view or ask", where: "here",
      body: <>Below, pick <b>Can view</b> or <b>Can ask</b> for a team on one of your agents, or for one person. Nothing is shared until you do.</>,
      act: null,
    },
  ];
  const left = steps.filter((s) => !s.done).length;
  if (hidden || !left) return null;
  const next = steps.find((s) => !s.done)!;

  return (
    <AnimatePresence>
      <motion.section className="setup" aria-label="Getting set up" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
        <header className="setup-head">
          <div>
            <h2 className="t-title">Get set up</h2>
            <p className="t-fine">{steps.length - left} of {steps.length} done. Each step ticks itself off when Mesh sees it.</p>
          </div>
          <button type="button" className="icon-btn" aria-label="Hide the setup steps" onClick={() => { localStorage.setItem(HIDE, "1"); setHidden(true); }}><X size={16} /></button>
        </header>
        <ol className="setup-steps">
          {steps.map((s, i) => (
            <li key={s.id} className="setup-step" data-done={s.done || undefined} data-next={s === next || undefined}>
              <span className="setup-n" aria-hidden="true">{s.done ? <Check size={14} strokeWidth={2.4} /> : i + 1}</span>
              <div className="setup-main">
                <b>{s.title}<small>{s.done ? "done" : s.where}</small></b>
                {s === next && <><p className="t-fine">{s.body}</p>{s.act && <div className="setup-act">{s.act}</div>}</>}
              </div>
            </li>
          ))}
        </ol>
      </motion.section>
    </AnimatePresence>
  );
}
