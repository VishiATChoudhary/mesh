import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent } from "react";
import { animate, motion, useMotionValue, useTransform } from "framer-motion";
import { ArrowRight, Check, LoaderCircle } from "../../ui/icons";

/* ══ Slide to confirm ═════════════════════════════════════
   From Bencho's free "Slide to confirm" block (MIT, see ../LICENSE-bencho),
   adapted for Mesh:
   - the track takes the width of its container (between 240 and 420 px);
   - the commit calls `onConfirm`, and the handle, now filling the track,
     says `busyLabel` while it waits; a true answer settles on `doneLabel`
     and stays (it is a real action, not a demo, so it does not reset);
     a false one sends the handle home to be tried again;
   - the handle is a real button: Enter or Space slides it across for
     people who are not using a pointer.

   The handle follows the finger and past the end of the track it takes
   over. On commit it unfurls leftward and fills the track it crossed:
   the handle is placed by `x` and sized by `GRIP + (anchor - x)`, so its
   right edge stays put by arithmetic while it opens out behind itself. */

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

const H = 56;
const PAD = 4;
const GRIP = H - PAD * 2;
const MIN = 240;
const MAX = 420;
const SWELL = 1.03;

type State = "idle" | "busy" | "done";

export function SlideConfirm({
  label = "Slide to confirm",
  busyLabel = "Working",
  doneLabel = "Confirmed",
  onConfirm,
  speed = 50,
  disabled = false,
}: {
  label?: string;
  busyLabel?: string;
  doneLabel?: string;
  onConfirm?: () => Promise<boolean> | boolean;
  speed?: number;
  disabled?: boolean;
}) {
  const [state, setState] = useState<State>("idle");
  const [held, setHeld] = useState(false);
  const [hot, setHot] = useState(false);
  const box = useRef<HTMLDivElement | null>(null);
  const track = useRef<HTMLDivElement | null>(null);
  const grip = useRef<{ id: number; grab: number | null } | null>(null);
  const [span, setSpan] = useState(320);

  /* the track is as wide as the space it is given */
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => setSpan(clamp(Math.round(el.getBoundingClientRect().width), MIN, MAX));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const x = useMotionValue(0);
  const anchor = useMotionValue(0);
  const pulse = useMotionValue(1);
  const shown = useMotionValue(1);

  const TRAVEL = span - PAD * 2 - GRIP;
  const gripR = GRIP / 2;

  const stiff = 260 + (clamp(speed, 0, 100) / 100) * 640;
  const spring = { type: "spring" as const, stiffness: stiff, damping: 2 * Math.sqrt(stiff * 0.9), mass: 0.9 };
  /* the return is under-damped; the overshoot turns into a squash against the wall */
  const home = { ...spring, damping: 2 * Math.sqrt(stiff * 0.9) * 0.62 };

  const loose = useRef<(() => void) | null>(null);
  const live = useRef<{ move: (e: PointerEvent) => void; up: (e: PointerEvent) => void }>({ move: () => {}, up: () => {} });
  useEffect(() => () => { loose.current?.(); }, []);

  /* the drag is followed on the window, bound at the press, so a release anywhere ends it */
  const watch = () => {
    loose.current?.();
    const onMove = (e: PointerEvent) => live.current.move(e);
    const onUp = (e: PointerEvent) => { live.current.up(e); loose.current?.(); };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    loose.current = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      loose.current = null;
    };
  };

  const seen = useTransform(x, (v) => clamp(v, 0, TRAVEL));
  const wide = useTransform([seen, anchor], ([v, a]: number[]) => GRIP + clamp(a - v, 0, TRAVEL));
  const over = useTransform(x, (v) => Math.max(0, -v));
  const squash = useTransform(over, (o) => 1 - Math.min(0.08, o / 110));
  const wash = useTransform(seen, (v) => v + GRIP);
  const say = useTransform(seen, [0, TRAVEL * 0.55], [1, 0]);
  const arrow = useTransform([seen, shown], ([v, on]: number[]) =>
    on * clamp(1 - (v - TRAVEL * 0.55) / (TRAVEL * 0.4), 0, 1));
  const swell = hot && !held && state === "idle" && !disabled;
  const sx = useTransform(squash, (q) => q * (swell ? SWELL : 1));
  const sy = useTransform(squash, (q) => (1 / q) * (swell ? SWELL : 1));

  const local = (clientX: number) => {
    const b = track.current?.getBoundingClientRect();
    if (!b) return 0;
    const k = b.width / span;
    return (clientX - b.left) / (k || 1);
  };

  /* back to the start, the unfurl played backwards */
  const undo = () => {
    setState("idle");
    animate(shown, 1, { duration: 0.22, delay: 0.12 });
    animate(anchor, 0, { type: "spring", stiffness: 380, damping: 34, mass: 0.9 });
  };

  /* set the moment a slide commits, synchronously, so a repeated Enter or a second press while the handle is still
     travelling cannot confirm twice; cleared only when a failed confirm sends the handle home */
  const committed = useRef(false);

  /* callers set `committed` first: run() happens once per slide */
  const run = async () => {
    setState("busy");
    anchor.set(x.get());
    animate(shown, 0, { duration: 0.16 });
    animate(x, 0, spring);
    animate(pulse, [1, 0.974, 1], { duration: 0.42, times: [0, 0.62, 1], ease: [0.33, 0.55, 0.2, 1], delay: 0.1 });
    let ok = false;
    try { ok = !!(await onConfirm?.()); } catch { ok = false; }
    if (ok) setState("done");
    else { committed.current = false; undo(); }
  };

  const down = (e: RPointerEvent) => {
    if (state !== "idle" || disabled || committed.current) return;
    e.stopPropagation();
    grip.current = { id: e.pointerId, grab: null };
    setHeld(true);
    try { track.current?.setPointerCapture(e.pointerId); } catch { /* not a live pointer */ }
    watch();
  };

  const move = (e: PointerEvent) => {
    const g = grip.current;
    if (!g || g.id !== e.pointerId) return;
    const at = local(e.clientX);
    if (g.grab === null) { g.grab = at - x.get(); return; }
    x.set(clamp(at - g.grab, 0, TRAVEL));
  };

  const up = (e: PointerEvent) => {
    const g = grip.current;
    if (!g) return;
    grip.current = null;
    try { track.current?.releasePointerCapture?.(e.pointerId); } catch { /* never captured */ }
    setHeld(false);
    if (x.get() >= TRAVEL - 0.5 && !committed.current) { committed.current = true; run(); }
    else animate(x, 0, home);
  };

  live.current = { move, up };

  /* the keyboard's way across: the same slide, played for you */
  const key = (e: KeyboardEvent) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    if (state !== "idle" || disabled || committed.current || e.repeat) return;
    committed.current = true;
    animate(x, TRAVEL, { duration: 0.42, ease: [0.33, 0.55, 0.2, 1] }).then(run);
  };

  const words = state === "done" ? doneLabel : busyLabel;

  return (
    <div className="sld" ref={box} style={{ height: H }} data-disabled={disabled || undefined}>
      <motion.div
        className="sld-track"
        ref={track}
        style={{ width: span, scale: pulse }}
        data-held={held || undefined}
        data-state={state}
        onPointerDown={down}
      >
        <motion.i className="sld-wash" aria-hidden="true" style={{ width: wash, borderRadius: gripR }} />
        <motion.span className="sld-say" style={{ opacity: say }}>{label}</motion.span>
        <motion.button
          type="button"
          className="sld-grip"
          onPointerEnter={() => setHot(true)}
          onPointerLeave={() => setHot(false)}
          onKeyDown={key}
          disabled={disabled}
          style={{ x: seen, scaleX: sx, scaleY: sy, width: wide, borderRadius: gripR }}
          aria-label={state === "idle" ? `${label}. Press Enter to confirm` : words}
          aria-live="polite"
        >
          <motion.span className="sld-arrow" style={{ opacity: arrow }} aria-hidden="true">
            <ArrowRight size={20} strokeWidth={2} />
          </motion.span>
          <motion.span
            className="sld-done"
            aria-hidden="true"
            initial={false}
            animate={{ opacity: state === "idle" ? 0 : 1, scale: state === "idle" ? 0.7 : 1 }}
            transition={{ duration: 0.16, ease: [0.33, 0.55, 0.2, 1] }}
          >
            {state === "done"
              ? <Check size={20} strokeWidth={2} />
              : <LoaderCircle className="sld-spin" size={18} strokeWidth={2} />}
            {words}
          </motion.span>
        </motion.button>
      </motion.div>
    </div>
  );
}
