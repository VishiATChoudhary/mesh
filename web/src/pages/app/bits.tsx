import { createContext, useContext, useEffect, useRef, useState, type ReactNode, type SelectHTMLAttributes } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, ChevronDown, Copy, Infinity as Forever } from "../../ui/icons";
import { toast } from "../../blocks/toast-stack/ToastStack";
import { play } from "../../lib/sound";
import type { State } from "./data";

/* The small pieces every section uses: the page's state and actions, a confirm-by-pressing-again button, a copyable
   value, the expiry ring, empty states and section heads. */

export type Ctx = {
  S: State;
  reload: () => Promise<void>;
  /* run an action; on success read everything fresh and say `msg`; on failure say what the hub said */
  act: (fn: () => Promise<unknown>, msg?: string | ((r: unknown) => string | null) | null) => Promise<boolean>;
  go: (sec: string) => void;
  setOrg: (id: string) => void;
};
export const AppCtx = createContext<Ctx | null>(null);
export const useApp = () => useContext(AppCtx)!;

/* a toast: the first sentence is the title, anything after it the line below, so nothing is cut off */
export function say(text: string) {
  const k = text.indexOf(". ");
  toast({ kind: "success", title: k > 0 ? text.slice(0, k + 1) : text, body: k > 0 ? text.slice(k + 2) : undefined });
  play("tick");
}
export function oops(e: unknown) { toast({ kind: "error", title: e instanceof Error ? e.message : String(e), ttl: 8000 }); }

/* ── a head for a section of a page ── */
export function Head({ title, note, children }: { title: string; note?: ReactNode; children?: ReactNode }) {
  return (
    <div className="sec-head">
      <div>
        <h2 className="t-title">{title}</h2>
        {note && <p className="t-fine sec-note">{note}</p>}
      </div>
      {children && <div className="sec-tools">{children}</div>}
    </div>
  );
}

export function PageHead({ title, lede, children }: { title: string; lede: ReactNode; children?: ReactNode }) {
  return (
    <header className="page-head">
      <div>
        <h1 className="t-display">{title}</h1>
        <p className="t-lede page-lede">{lede}</p>
      </div>
      {children}
    </header>
  );
}

export function Empty({ icon, children }: { icon?: ReactNode; children: ReactNode }) {
  return <div className="empty">{icon && <span className="empty-icon">{icon}</span>}<p>{children}</p></div>;
}

/* ── a destructive action: the first press arms it and a bar drains for four seconds; a second press does it ── */
export function PressTwice({ label, armed: armedLabel, onConfirm, variant = "danger", size = "sm", icon }: {
  label: string; armed?: string; onConfirm: () => Promise<unknown> | void; variant?: "danger" | "quiet"; size?: "sm" | "md"; icon?: ReactNode;
}) {
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = window.setTimeout(() => setArmed(false), 4000);
    return () => window.clearTimeout(t);
  }, [armed]);
  const press = async () => {
    if (busy) return;
    if (!armed) { setArmed(true); play("tick"); return; }
    setBusy(true);
    try { await onConfirm(); } finally { setBusy(false); setArmed(false); }
  };
  return (
    <button type="button" className="twice" data-variant={variant} data-size={size} data-armed={armed || undefined} disabled={busy}
      onClick={press} onBlur={() => setArmed(false)} aria-live="polite">
      {armed && <span className="twice-drain" aria-hidden="true" />}
      {icon}
      <span>{armed ? armedLabel || "Press again" : label}</span>
    </button>
  );
}

/* ── a value to copy: an invite link, a TXT record, a command ── */
export function CopyField({ value, label, mono = true }: { value: string; label: string; mono?: boolean }) {
  const [done, setDone] = useState(false);
  const ref = useRef<HTMLElement | null>(null);
  const copy = async () => {
    try { await navigator.clipboard.writeText(value); }
    catch {
      const r = document.createRange();
      if (ref.current) { r.selectNodeContents(ref.current); getSelection()?.removeAllRanges(); getSelection()?.addRange(r); }
    }
    setDone(true);
    window.setTimeout(() => setDone(false), 1600);
  };
  return (
    <div className="copy" data-done={done || undefined}>
      <code ref={ref} className={mono ? "" : "copy-sans"}>{value}</code>
      <button type="button" className="copy-btn" onClick={copy} aria-label={`Copy ${label}`}>
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span key={done ? "y" : "n"} initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.6 }} transition={{ duration: 0.16 }}>
            {done ? <Check size={15} /> : <Copy size={15} />}
          </motion.span>
        </AnimatePresence>
        <span>{done ? "Copied" : "Copy"}</span>
      </button>
    </div>
  );
}

/* ── a styled native select: keeps the platform's own picker and its accessibility ── */
export function Select({ children, className, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className={["sel", className || ""].join(" ")}>
      <select {...rest}>{children}</select>
      <ChevronDown size={15} aria-hidden="true" />
    </span>
  );
}

/* ── how long a grant has left, as a ring that drains ──
   The hub tells us when a grant ends but not when it began, so the ring cannot be a share of the grant's own life.
   It is a share of the window it falls in (the dashboard's choices: 4 hours, a day, a week; longer ones are read
   against a month), which is honest about what we know: a full ring is "the whole window left", and it drains
   live. A grant without an end is a closed ring with the infinity mark. */
const WINDOWS = [4, 24, 168, 720].map((h) => h * 3600_000);
export function ExpiryRing({ until, size = 34, tone = "var(--accent)" }: { until: number | null; size?: number; tone?: string }) {
  const [, tick] = useState(0);
  useEffect(() => { const t = window.setInterval(() => tick((n) => n + 1), 30_000); return () => window.clearInterval(t); }, []);
  const r = size / 2 - 3, c = 2 * Math.PI * r;
  if (until == null) {
    return (
      <span className="ring" style={{ width: size, height: size }} title="Until you revoke it">
        <svg className="ring-svg" width={size} height={size} aria-hidden="true"><circle cx={size / 2} cy={size / 2} r={r} className="ring-track" style={{ stroke: tone, opacity: 0.9 }} /></svg>
        <Forever size={size * 0.42} aria-hidden="true" style={{ color: tone }} />
      </span>
    );
  }
  const rest = Math.max(0, until - Date.now());
  const win = WINDOWS.find((w) => rest <= w) || WINDOWS[WINDOWS.length - 1];
  const frac = Math.min(1, rest / win);
  return (
    <span className="ring" style={{ width: size, height: size }} title={`Ends ${new Date(until).toLocaleString()}`}>
      <svg className="ring-svg" width={size} height={size} aria-hidden="true" style={{ rotate: "-90deg" }}>
        <circle cx={size / 2} cy={size / 2} r={r} className="ring-bg" />
        <motion.circle cx={size / 2} cy={size / 2} r={r} className="ring-track" style={{ stroke: frac < 0.15 ? "var(--warn)" : tone }}
          strokeDasharray={c} initial={{ strokeDashoffset: c }} animate={{ strokeDashoffset: c * (1 - frac) }} transition={{ duration: 1.1, ease: [0.22, 1, 0.36, 1] }} />
      </svg>
    </span>
  );
}

/* ── the person and agent chips used in rows ── */
export function Kind({ kind }: { kind: string }) {
  const known = ["claude", "codex", "cursor", "opencode", "antigravity", "copilot"];
  const mono = ["codex", "cursor", "opencode", "copilot"].includes(kind); // drawn in currentColor, which an <img> makes black
  return known.includes(kind) ? <img className="kind" data-mono={mono || undefined} src={`/logos/${kind}.svg`} alt={kind} width={14} height={14} /> : <span className="kind kind-x" aria-label={kind}>{kind.slice(0, 1).toUpperCase()}</span>;
}
