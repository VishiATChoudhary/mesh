import { type CSSProperties, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { CircleCheck, CircleX, Info, TriangleAlert, X, type Icon as LucideIcon } from "../../ui/icons";

/* ══ Toast stack ══════════════════════════════════════════
   From Bencho's free "Toast stack" block (MIT, see ../LICENSE-bencho),
   adapted for Mesh: the demo pool is gone, toasts come from `toast()`
   anywhere on the page, they leave on their own after a while (not while
   you are reading the stack), and the stack sits in a corner of the
   viewport. The behaviour is Bencho's: the newest in front, the ones
   before it tucked behind with a sliver showing, and pointing at the
   stack fans it out into a list. One spring places every toast, so
   opening, closing, leaving and arriving are all the same move. */

export type ToastKind = "success" | "info" | "error" | "warning";
export type Toast = {
  id: number;
  kind: ToastKind;
  title: string;
  body?: string;
  action?: { label: string; run: () => void };
  /* ms on screen; 0 stays until dismissed */
  ttl?: number;
};

const ICON: Record<ToastKind, LucideIcon> = { success: CircleCheck, info: Info, error: CircleX, warning: TriangleAlert };

/* ── the store: a list and its listeners, no context needed ── */
let list: Toast[] = [];
let seq = 0;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
export function toast(t: Omit<Toast, "id">) {
  const id = ++seq;
  list = [{ ttl: 6000, ...t, id }, ...list].slice(0, 5);
  emit();
  return id;
}
export function dismiss(id: number) {
  list = list.filter((t) => t.id !== id);
  emit();
}
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
const snapshot = () => list;

const H = 64;
const SHOWN = 3;
const SPRING = { type: "spring", stiffness: 380, damping: 34, mass: 1 } as const;

export function ToastStack({ peek = 12, gap = 10, corner = 18 }: { peek?: number; gap?: number; corner?: number }) {
  const stack = useSyncExternalStore(subscribe, snapshot, snapshot);
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement | null>(null);

  /* each toast leaves on its own clock, paused while the stack is open */
  useEffect(() => {
    if (open) return;
    const timers = stack.filter((t) => t.ttl).map((t) => window.setTimeout(() => dismiss(t.id), t.ttl));
    return () => timers.forEach(window.clearTimeout);
  }, [stack, open]);

  useEffect(() => { if (!stack.length) setOpen(false); }, [stack.length]);

  const shown = stack.slice(0, SHOWN);
  const count = shown.length;
  const listH = count * H + Math.max(0, count - 1) * gap;
  /* anchored at the bottom: the front toast sits on the floor, the rest rise above it */
  const place = (k: number) => {
    if (open) return { y: listH - H - k * (H + gap), scale: 1 };
    const d = Math.min(k, SHOWN - 1);
    return { y: listH - H - d * peek, scale: 1 - d * 0.05 };
  };

  return (
    <div
      ref={root}
      className="tst"
      role="region"
      aria-label="Notifications"
      aria-live="polite"
      data-open={open || undefined}
      style={{ height: listH, ["--tst-r" as string]: `${corner}px` } as CSSProperties}
      onPointerOver={() => setOpen(true)}
      onPointerOut={(e) => {
        const to = e.relatedTarget as Node | null;
        if (!to || !root.current?.contains(to)) setOpen(false);
      }}
      onFocus={() => setOpen(true)}
      onBlur={(e) => { if (!root.current?.contains(e.relatedTarget as Node | null)) setOpen(false); }}
    >
      <AnimatePresence initial={false}>
        {shown.map((t, k) => {
          const Icon = ICON[t.kind];
          const p = place(k);
          const front = k === 0;
          return (
            <motion.div
              key={t.id}
              className="tst-toast"
              data-kind={t.kind}
              data-front={front || undefined}
              role={t.kind === "error" ? "alert" : "status"}
              style={{ height: H, zIndex: SHOWN - k }}
              initial={{ y: listH - H + 24, scale: 1, opacity: 0, x: 0 }}
              animate={{ y: p.y, scale: p.scale, opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 60, transition: { duration: 0.22, ease: [0.4, 0, 1, 1] } }}
              transition={SPRING}
              aria-hidden={!open && !front ? true : undefined}
            >
              <span className="tst-icon"><Icon size={18} strokeWidth={2} aria-hidden="true" /></span>
              <span className="tst-text">
                <b>{t.title}</b>
                {t.body && <span>{t.body}</span>}
              </span>
              {t.action && (
                <button type="button" className="tst-act" tabIndex={open || front ? 0 : -1}
                  onClick={() => { t.action?.run(); dismiss(t.id); }}>
                  {t.action.label}
                </button>
              )}
              <button type="button" className="tst-x" aria-label={`Dismiss ${t.title}`} tabIndex={open || front ? 0 : -1}
                onClick={() => dismiss(t.id)}>
                <X size={16} strokeWidth={2} aria-hidden="true" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
