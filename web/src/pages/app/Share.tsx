import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, LayoutGroup, motion } from "framer-motion";
import { ChevronDown, Plus, X } from "../../ui/icons";
import { post } from "../../lib/api";
import { Orb } from "../../ui/Orb";
import { toast } from "../../blocks/toast-stack/ToastStack";
import { useApp } from "./bits";
import { useSetRight, rightOf } from "./Rights";
import { asRight, nameOf, type Agent, type Person, type Right, type Team } from "./data";

/* ══ Sharing, the quiet way ═══════════════════════════════
   The pieces the "Shared by you" panels and "Shared with you" are built from: a three-way slider instead of a
   dropdown, one picker for people, teams and orgs, avatars that tell the three apart, and removal that waits five
   seconds with Undo before it calls the hub. */

const spring = { type: "spring" as const, stiffness: 520, damping: 38 };
export const ease = [0.22, 1, 0.36, 1] as const;

/* ── the slider: None, View, Ask; the knob springs to the choice ── */
const OPTS: { v: Right; label: string }[] = [{ v: "none", label: "None" }, { v: "read", label: "View" }, { v: "ask", label: "Ask" }];
export function Seg({ value, onChange, label, only }: { value: Right; onChange: (r: Right) => void; label: string; only?: Right[] }) {
  const id = useMemo(() => Math.random().toString(36).slice(2), []);
  return (
    <div className="seg" role="radiogroup" aria-label={label} onClick={(e) => e.stopPropagation()}>
      {OPTS.filter((o) => !only || only.includes(o.v)).map((o) => (
        <button key={o.v} type="button" role="radio" aria-checked={value === o.v} onClick={() => value !== o.v && onChange(o.v)}>
          {value === o.v && <motion.span layoutId={`seg-${id}`} className="seg-knob" transition={spring} />}
          <span className="seg-label">{o.label}</span>
        </button>
      ))}
    </div>
  );
}

/* a person's right on one agent, applied at once; the knob moves first and goes back if the hub says no */
export function PersonSeg({ p, a }: { p: Person; a: Agent }) {
  const { S } = useApp();
  const set = useSetRight();
  const { now } = rightOf(S, p, a);
  const [shown, setShown] = useState<Right>(now);
  useEffect(() => setShown(now), [now]);
  return <Seg value={shown} label={`${nameOf(p)} on ${a.name}`} onChange={async (v) => { setShown(v); if (!(await set(p, a, v))) setShown(now); }} />;
}

/* what everyone on a team can do with your agents there */
export function TeamSeg({ team, label }: { team: Team; label: string }) {
  const { S, act } = useApp();
  const now: Right = asRight(S.open[team.id]);
  const [shown, setShown] = useState<Right>(now);
  useEffect(() => setShown(now), [now]);
  return (
    <Seg value={shown} label={`What ${label} can do`} onChange={async (v) => {
      setShown(v);
      const ok = await act(() => post("open", { set: true, team: team.id, level: v === "none" ? "off" : v }),
        v === "none" ? `${label} no longer views or asks.` : `${label} ${v === "read" ? "can view" : "can ask"} now.`);
      if (!ok) setShown(now);
    }} />
  );
}

/* ── avatars: people are round, teams are rounded squares, orgs are squares with a ring ── */
export type Who = { kind: "person"; p: Person } | { kind: "team"; t: Team } | { kind: "org"; t: Team; org: string };
export function WhoMark({ w, size = 28 }: { w: Who; size?: number }) {
  if (w.kind === "person") return <Orb seed={w.p.handle} size={size} />;
  const name = w.kind === "org" ? w.org : w.t.name;
  return <span className="who-mark" data-kind={w.kind} style={{ width: size, height: size, fontSize: size * 0.4 }} aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>;
}

/* ── remove now, call the hub in five seconds; Undo in the toast puts it back ── */
export function useLater() {
  const { act } = useApp();
  const [gone, setGone] = useState<Set<string>>(() => new Set());
  const back = (key: string) => setGone((g) => { const n = new Set(g); n.delete(key); return n; });
  const later = (key: string, title: string, run: () => Promise<unknown>) => {
    setGone((g) => new Set(g).add(key));
    let undone = false;
    const t = window.setTimeout(() => { if (!undone) void act(run, null).then((ok) => { if (!ok) back(key); }); }, 5000);
    toast({ kind: "info", title, ttl: 5000, action: { label: "Undo", run: () => { undone = true; window.clearTimeout(t); back(key); } } });
  };
  return { gone, later };
}

/* ── the picker: one popover for people, teams and orgs, then a level step ── */
export type Option = { key: string; w: Who; name: string; meta: string; added: boolean };
export function Picker({ options, onPick, label = "Add person, team or org" }: { options: Record<"person" | "team" | "org", Option[]>; onPick: (o: Option, level: "read" | "ask") => void; label?: string }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"person" | "team" | "org">("person");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<Option | null>(null);
  const box = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", off); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", off); document.removeEventListener("keydown", esc); };
  }, [open]);
  const shown = options[tab].filter((o) => o.name.toLowerCase().includes(q.toLowerCase()));
  const TABS = [["person", "People"], ["team", "Teams"], ["org", "Orgs"]] as const;
  return (
    <div className="pick" ref={box} onClick={(e) => e.stopPropagation()}>
      <button type="button" className="pick-btn" aria-expanded={open} onClick={() => { setOpen((v) => !v); setSel(null); setQ(""); }}>
        <Plus size={13} aria-hidden="true" />{label}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div className="pick-pop" initial={{ opacity: 0, scale: 0.94, y: -6 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.96, y: -4, transition: { duration: 0.12 } }}
            transition={{ type: "spring", stiffness: 480, damping: 32 }}>
            <AnimatePresence mode="popLayout" initial={false}>
              {!sel ? (
                <motion.div key="list" initial={{ x: -40, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: -40, opacity: 0 }} transition={{ duration: 0.25, ease }}>
                  <LayoutGroup id="pick-tabs">
                    <div className="pick-tabs" role="tablist">
                      {TABS.map(([k, l]) => (
                        <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => { setTab(k); setQ(""); }}>
                          {tab === k && <motion.span layoutId="pick-tab" className="pick-tab-knob" transition={spring} />}
                          <span>{l}</span>
                        </button>
                      ))}
                    </div>
                  </LayoutGroup>
                  <input className="pick-q" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${TABS.find((t) => t[0] === tab)![1].toLowerCase()}`} />
                  <ul className="pick-list">
                    {shown.length ? shown.map((o, i) => (
                      <motion.li key={o.key} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.025, duration: 0.22 }}>
                        <button type="button" className="pick-it" disabled={o.added} onClick={() => setSel(o)}>
                          <WhoMark w={o.w} size={22} /><span className="pick-name">{o.name}</span><span className="pick-meta">{o.added ? "added" : o.meta}</span>
                        </button>
                      </motion.li>
                    )) : <li className="pick-none">Nobody to add here.</li>}
                  </ul>
                </motion.div>
              ) : (
                <motion.div key="level" initial={{ x: 40, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 40, opacity: 0 }} transition={{ duration: 0.25, ease }}>
                  <button type="button" className="pick-back" onClick={() => setSel(null)}><ChevronDown size={13} style={{ rotate: "90deg" }} aria-hidden="true" />Back</button>
                  <div className="pick-chosen"><WhoMark w={sel.w} size={30} /><span><b>{sel.name}</b><small>{sel.meta}</small></span></div>
                  {([["read", "Can view", "Their agent reads what yours has worked on."], ["ask", "Can ask", "Their agent questions a read-only copy of yours."]] as const).map(([v, n, s]) => (
                    <button key={v} type="button" className="pick-level" onClick={() => { onPick(sel, v); setOpen(false); }}>
                      <b>{n}</b><small>{s}</small>
                    </button>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/* the round × that shows on hover */
export function RemoveX({ label, onClick }: { label: string; onClick: () => void }) {
  return <button type="button" className="rm-x" aria-label={label} title={label} onClick={(e) => { e.stopPropagation(); onClick(); }}><X size={13} /></button>;
}

export function Stack({ items, max = 5 }: { items: { key: string; node: ReactNode }[]; max?: number }) {
  const more = items.length - max;
  return (
    <span className="stack">
      {items.slice(0, max).map((x, i) => <motion.span key={x.key} className="stack-it" initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.04 }}>{x.node}</motion.span>)}
      {more > 0 && <span className="stack-more">+{more}</span>}
    </span>
  );
}
