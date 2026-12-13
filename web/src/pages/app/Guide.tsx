import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, Copy, LoaderCircle, X } from "../../ui/icons";
import { Button } from "../../ui/Button";
import { setupPrompt } from "../../lib/prompt";
import { useApp } from "./bits";
import { mine, type State } from "./data";

/* ══ The guide ═════════════════════════════════════════════
   A first-run walk through the dashboard. Each stop lights up the real part of the page it talks about and a card
   beside it says what it is for. The page under the light stays usable, so a stop that asks for something (make an
   organization, invite someone) is done right there, and the card ticks itself off when the hub sees it.

   The first stop is the setup itself: a prompt to hand to a coding agent, which installs Mesh, signs in and shares
   its session. The guide watches for that and moves on by itself.

   Where you are is kept in this browser, so a reload picks up at the same stop. It starts on its own for an account
   with nothing set up; "Guide" in the header starts it again. */

const KEY = "mesh-guide";
const START = "mesh-guide-start";
export const startGuide = () => window.dispatchEvent(new Event(START));

type Stop = {
  id: string;
  sec: string;
  /* the first of these found on the page is lit; none means a card in the middle of the screen */
  at: string[];
  title: string | ((S: State) => string);
  body: (S: State) => ReactNode;
  /* something the hub can see happen */
  done?: (S: State) => boolean;
  /* what the card says while it waits, and once it has happened */
  wait?: string;
  ok?: (S: State) => string;
  /* move on by itself once done */
  auto?: boolean;
};

const others = (S: State) => S.people.filter((p) => !p.you);

const STOPS: Stop[] = [
  {
    id: "agent", sec: "home", at: [], title: "Hand the setup to your agent", auto: true,
    body: () => null, // drawn by <AgentStop />
    done: (S) => mine(S).length > 0,
  },
  {
    id: "shared", sec: "home", at: ['[data-guide="shared"] .panel', '[data-guide="shared"]'], title: (S) => (mine(S).length ? "Your session is on the Mesh" : "Shared sessions show up here"),
    body: (S) => <>{mine(S)[0] ? <><b>{mine(S)[0].name}</b> is the session your agent shared. </> : "Every session you share shows up here by name. "}Teammates never reach the session itself: a read-only copy answers for it, so your work is not interrupted. Nobody can view or ask it until you say so.</>,
  },
  {
    id: "org", sec: "orgs", at: ['[data-guide="org-new"]', '[data-guide="nav-orgs"]'], title: "Make a home for your team",
    body: (S) => S.orgs.length
      ? <>An organization is your company or group. Everyone in it shares one team, and you can make smaller ones under Teams.</>
      : <>An organization is your company or group. Type a name here and create it. Got an invite link from a colleague? Open that instead and skip this.</>,
    done: (S) => S.orgs.length > 0,
    wait: "Waiting for an organization",
    ok: (S) => `You are in ${S.orgs[0]?.name}`,
  },
  {
    id: "invite", sec: "orgs", at: ['[data-guide="invite"]', '[data-guide="nav-orgs"]'], title: "Bring in a teammate",
    body: () => <>Make an invite link and send it yourself: Mesh sends no email. Whoever opens it joins your organization. Joining shares nothing by itself.</>,
    done: (S) => others(S).length > 0,
    wait: "Nobody else here yet. You can do this later",
    ok: (S) => `${others(S).length === 1 ? "One teammate is" : `${others(S).length} teammates are`} here`,
  },
  {
    id: "rights", sec: "home", at: ['[data-guide="shared"] .panel-row', '[data-guide="shared"]'], title: "Decide who can view or ask",
    body: () => <>Each row is a team or a person. <b>Can view</b>: their agent reads what yours worked on. <b>Can ask</b>: their agent questions the read-only copy, on your usage. What you set for one person wins over their team.</>,
    done: (S) => Object.values(S.open).some(Boolean) || S.grants.given.some((g) => g.level !== "none"),
    wait: "Nothing is shared until you pick one",
    ok: () => "Someone can reach your session now",
  },
  {
    id: "requests", sec: "home", at: ['[data-guide="requests"]'], title: "Requests land here",
    body: () => <>When a teammate's agent needs context you have not opened up, it asks. You allow or decline here, per agent, and can set it to expire. That is the whole loop.</>,
  },
];

type Box = { x: number; y: number; w: number; h: number };
const CARD = 348;

export function Guide({ hold }: { hold: boolean }) {
  const { S, go, reload } = useApp();
  const fresh = !S.tokens.length || !mine(S).length;
  const [at, setAt] = useState<number | null>(() => {
    if (new URLSearchParams(location.search).get("guide")) return 0;
    const saved = localStorage.getItem(KEY);
    if (saved === "done") return null;
    const i = STOPS.findIndex((s) => s.id === saved);
    return i >= 0 ? i : fresh ? 0 : null;
  });
  const [box, setBox] = useState<Box | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const card = useRef<HTMLDivElement | null>(null);
  const scrolled = useRef<string | null>(null);
  const stop = at == null ? null : STOPS[at];

  const move = useCallback((i: number | null) => {
    setAt(i);
    setBox(null);
    scrolled.current = null;
    localStorage.setItem(KEY, i == null || i >= STOPS.length ? "done" : STOPS[i].id);
    if (i != null && STOPS[i]) go(STOPS[i].sec);
  }, [go]);
  const next = useCallback(() => move(at != null && at + 1 < STOPS.length ? at + 1 : null), [at, move]);

  useEffect(() => {
    const on = () => move(0);
    window.addEventListener(START, on);
    return () => window.removeEventListener(START, on);
  }, [move]);

  /* a reload in the middle of the guide: go back to the stop's page */
  useEffect(() => { if (stop) go(stop.sec); /* once, on mount */ }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /* while a stop waits on something outside this page (the agent, a teammate), look more often than the dashboard does */
  const waiting = !!stop?.done && !stop.done(S);
  useEffect(() => {
    if (!waiting || hold) return;
    const t = window.setInterval(() => { if (document.visibilityState === "visible") reload().catch(() => {}); }, 4000);
    return () => window.clearInterval(t);
  }, [waiting, hold, reload]);

  const isDone = !!stop?.done && stop.done(S);
  useEffect(() => {
    if (!stop?.auto || !isDone) return;
    const t = window.setTimeout(next, 1600);
    return () => window.clearTimeout(t);
  }, [stop, isDone, next]);

  /* follow the lit part of the page: it moves when the page scrolls, resizes or redraws */
  useLayoutEffect(() => {
    if (!stop || hold) return;
    const since = performance.now();
    const measure = () => {
      /* the part a stop means first may still be fading in with its page: only settle for the next best after a moment */
      const wanted = performance.now() - since < 900 ? stop.at.slice(0, 1) : stop.at;
      const el = wanted.map((q) => document.querySelector<HTMLElement>(q)).find((e) => e && e.offsetParent !== null);
      if (!el) { setBox((b) => (b ? null : b)); return; }
      const r = el.getBoundingClientRect();
      if (scrolled.current !== stop.id) {
        scrolled.current = stop.id;
        const top = innerWidth >= 720 && r.height < innerHeight - 260 ? r.top + scrollY - Math.max(96, (innerHeight - r.height) / 3) : r.top + scrollY - 96;
        window.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
      }
      const pad = 8;
      const b = { x: Math.round(r.left - pad), y: Math.round(r.top - pad), w: Math.round(r.width + pad * 2), h: Math.round(r.height + pad * 2) };
      setBox((o) => (o && o.x === b.x && o.y === b.y && o.w === b.w && o.h === b.h ? o : b));
    };
    measure();
    const t = window.setInterval(measure, 180);
    window.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure);
    return () => { window.clearInterval(t); window.removeEventListener("scroll", measure); window.removeEventListener("resize", measure); };
  }, [stop, hold]);

  /* the card sits under the lit part, else over it, else beside it, else in the corner */
  useLayoutEffect(() => {
    if (!stop || !box || !card.current) { setPos(null); return; }
    const h = card.current.offsetHeight, gap = 14, vw = innerWidth, vh = innerHeight;
    if (vw < 720) { setPos(null); return; }
    const left = Math.min(Math.max(16, box.x), vw - CARD - 16);
    let p: { left: number; top: number } | null = null;
    if (box.y + box.h + gap + h < vh - 12) p = { left, top: box.y + box.h + gap };
    else if (box.y - gap - h > 72) p = { left, top: box.y - gap - h };
    else if (box.x + box.w + gap + CARD < vw - 12) p = { left: box.x + box.w + gap, top: Math.min(Math.max(80, box.y), vh - h - 16) };
    else if (box.x - gap - CARD > 12) p = { left: box.x - gap - CARD, top: Math.min(Math.max(80, box.y), vh - h - 16) };
    setPos((o) => (o && p && o.left === p.left && o.top === p.top ? o : p));
  }, [stop, box, S]);

  useEffect(() => {
    if (!stop) return;
    const on = (e: KeyboardEvent) => { if (e.key === "Escape") move(null); };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [stop, move]);

  /* on a narrow screen the card is a sheet at the bottom: give the page room to scroll the lit part clear of it */
  const open = !!stop && !hold;
  useEffect(() => {
    document.documentElement.toggleAttribute("data-guide-on", open);
    return () => document.documentElement.removeAttribute("data-guide-on");
  }, [open]);

  if (!stop || at == null || hold) return null;
  const title = typeof stop.title === "function" ? stop.title(S) : stop.title;
  const centre = stop.at.length === 0;
  const last = at === STOPS.length - 1;

  return (
    <>
      {centre
        ? <motion.div className="guide-scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.25 }} />
        : box && <div className="guide-light" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} aria-hidden="true" />}
      <AnimatePresence mode="wait">
        <motion.div key={stop.id} ref={card} className="guide-card" data-centre={centre || undefined} data-loose={(!centre && !pos) || undefined}
          style={!centre && pos ? { left: pos.left, top: pos.top } : undefined} role="dialog" aria-label={`Guide: ${title}`}
          initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}>
          <header className="guide-head">
            <span className="guide-count">{at + 1} / {STOPS.length}</span>
            <span className="guide-dots" aria-hidden="true">{STOPS.map((s, i) => <i key={s.id} data-on={i === at || undefined} data-past={i < at || undefined} />)}</span>
            <button type="button" className="icon-btn" aria-label="Close the guide" onClick={() => move(null)}><X size={15} /></button>
          </header>
          <h2 className="guide-title">{title}</h2>
          {stop.id === "agent" ? <AgentStop S={S} /> : <p className="guide-body">{stop.body(S)}</p>}
          {stop.done && stop.id !== "agent" && (
            <p className="guide-state" data-done={isDone || undefined}>
              {isDone ? <Check size={14} strokeWidth={2.4} /> : <LoaderCircle size={14} className="guide-spin" />}
              {isDone ? stop.ok?.(S) : stop.wait}
            </p>
          )}
          <footer className="guide-foot">
            {at > 0 ? <Button variant="ghost" onClick={() => move(at - 1)}>Back</Button> : <Button variant="ghost" onClick={() => move(null)}>Skip the guide</Button>}
            <Button variant={stop.done && !isDone ? "secondary" : "primary"} onClick={next}>
              {last ? "Done" : stop.done && !isDone ? (stop.id === "agent" ? "I'll do this later" : "Skip") : "Next"}
            </Button>
          </footer>
        </motion.div>
      </AnimatePresence>
    </>
  );
}

/* the first stop: the prompt, and the three things the hub sees happen once an agent runs it */
function AgentStop({ S }: { S: State }) {
  const hub = location.origin;
  const text = setupPrompt(hub);
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); } catch { /* no clipboard: the landing page has the same prompt */ }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2200);
  };
  const signed = S.tokens.length > 0, shared = mine(S).length > 0;
  const lines = [
    { ok: copied || signed, text: "Paste the prompt into Claude Code, Codex, Cursor or any agent you use" },
    { ok: signed, text: <>It installs Mesh and shows you a code. Confirm it on <a href="/device" target="_blank" rel="noreferrer">this page</a></>, wait: !signed },
    { ok: shared, text: shared ? <>It shared <b>{mine(S)[0].name}</b></> : "It shares its session, and the guide moves on", wait: signed && !shared },
  ];
  return (
    <>
      <p className="guide-body">Your agent does the setup: it installs Mesh, signs in and shares the session it runs in. You confirm one code.</p>
      <div className="guide-prompt">
        <Button size="lg" icon={copied ? <Check size={16} /> : <Copy size={16} />} onClick={copy}>{copied ? "Copied. Paste it into your agent" : "Copy prompt"}</Button>
      </div>
      <ol className="guide-watch">
        {lines.map((l, i) => (
          <li key={i} data-done={l.ok || undefined}>
            <span aria-hidden="true">{l.ok ? <Check size={13} strokeWidth={2.6} /> : l.wait ? <LoaderCircle size={13} className="guide-spin" /> : i + 1}</span>
            <p>{l.text}</p>
          </li>
        ))}
      </ol>
    </>
  );
}
