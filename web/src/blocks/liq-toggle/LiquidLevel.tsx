import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { animate, motion, useMotionValue, useSpring, useTransform, useVelocity } from "framer-motion";

/* ══ Liquid toggle, three stops ═══════════════════════════
   From Bencho's free "Liquid toggle" block (MIT, see ../LICENSE-bencho),
   adapted for Mesh's standing access, which has three states and not
   two: off, read, ask. The droplet is Bencho's: one body that lengthens
   along its direction of travel and thins across it (area kept,
   scaleY = 1 / scaleX), driven by the velocity of a single motion value
   and settled by one spring. Mesh adds the stops with their names, the
   droplet taking the colour of the level it rests on, and radio-group
   semantics for a setting the server holds: arrow keys move the focus
   (no wrap, so Off never jumps to Ask), Space or Enter commits. While
   the page is saving it is aria-disabled and ignores input, but keeps
   the focus where it was. */

export type Stop<T extends string> = { value: T; label: string; tone: string; ink?: string };

const W = 74; // one stop
const PAD = 4;
const H = 40;

export function LiquidLevel<T extends string>({ stops, value, onChange, label, disabled }: {
  stops: Stop<T>[]; value: T; onChange: (v: T) => void; label: string; disabled?: boolean;
}) {
  const at = Math.max(0, stops.findIndex((s) => s.value === value));
  const x = useMotionValue(at * W);
  const vel = useVelocity(x);
  const eased = useSpring(vel, { stiffness: 380, damping: 34, mass: 0.6 });
  const lengthen = (v: number) => 1 + Math.min(0.45, Math.abs(v) / 900);
  const sx = useTransform(eased, lengthen);
  const sy = useTransform(eased, (v) => 1 / lengthen(v));
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const [cur, setCur] = useState<number | null>(null); // the stop with the focus, while it differs from the chosen one
  const tab = cur ?? at;

  useEffect(() => {
    const run = animate(x, at * W, { type: "spring", stiffness: 210, damping: 22, mass: 0.9 });
    return () => run.stop();
  }, [at, x]);

  const key = (e: KeyboardEvent) => {
    const d = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1
      : e.key === "Home" ? -stops.length : e.key === "End" ? stops.length : 0;
    if (!d) return;
    e.preventDefault();
    const n = Math.min(stops.length - 1, Math.max(0, tab + d));
    setCur(n);
    refs.current[n]?.focus();
  };

  return (
    <div className="liq3" role="radiogroup" aria-label={label} aria-disabled={disabled || undefined} aria-busy={disabled || undefined}
      style={{ width: W * stops.length + PAD * 2, height: H + PAD * 2 }} onKeyDown={key} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setCur(null); }}>
      <motion.span className="liq3-drop" aria-hidden="true"
        style={{ x, scaleX: sx, scaleY: sy, width: W, height: H, left: PAD, top: PAD, background: stops[at].tone }} />
      {stops.map((s, i) => (
        <button key={s.value} ref={(el) => { refs.current[i] = el; }} type="button" role="radio" aria-checked={i === at}
          tabIndex={i === tab ? 0 : -1} aria-disabled={disabled || undefined} className="liq3-stop" data-on={i === at || undefined}
          style={{ width: W, height: H, left: PAD + i * W, top: PAD, ...(i === at && s.ink ? { color: s.ink } : {}) }}
          onFocus={() => setCur(i)}
          onClick={() => { if (!disabled && i !== at) onChange(s.value); }}>
          {s.label}
        </button>
      ))}
    </div>
  );
}
