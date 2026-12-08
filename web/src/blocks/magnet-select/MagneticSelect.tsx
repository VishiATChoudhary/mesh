import { useRef, type KeyboardEvent } from "react";
import { motion } from "framer-motion";

/* ══ Magnetic select ══════════════════════════════════════
   From Bencho's free "Magnetic select" block (MIT, see ../LICENSE-bencho),
   adapted for Mesh as a role chooser. Bencho's idea is kept: the choice
   is a magnet, not a highlight. The chosen chip swells and takes the
   ink, and the others are shoved out of its way, hardest next to it and
   less with distance, so which one is chosen reads from across the room.
   Mesh's version is a row of named chips (a role is a word, not a
   picture), the shove is along the row, and it is a radio group with
   arrow keys. One spring with a damping ratio places everything. */

export type Choice<T extends string> = { value: T; label: string; hint?: string };

const zeta = 0.62;
const spring = (k: number, mass = 1) => ({ type: "spring" as const, stiffness: k, damping: 2 * Math.sqrt(k * mass) * zeta, mass });

export function MagneticSelect<T extends string>({ options, value, onChange, label, disabled, size = "md" }: {
  options: Choice<T>[]; value: T; onChange: (v: T) => void; label: string; disabled?: boolean; size?: "sm" | "md";
}) {
  const at = options.findIndex((o) => o.value === value);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const grow = 1.1;
  const push = size === "sm" ? 6 : 8;

  const key = (e: KeyboardEvent) => {
    const d = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const n = ((at < 0 ? 0 : at) + d + options.length) % options.length;
    refs.current[n]?.focus();
    onChange(options[n].value);
  };

  return (
    <div className="mag" data-size={size} role="radiogroup" aria-label={label} aria-disabled={disabled || undefined} onKeyDown={key}>
      {options.map((o, i) => {
        const on = i === at;
        const far = at < 0 ? 0 : i - at;
        const shove = on || at < 0 ? 0 : Math.sign(far) * push * Math.pow(0.55, Math.abs(far) - 1);
        return (
          <motion.button key={o.value} ref={(el) => { refs.current[i] = el; }} type="button" role="radio" aria-checked={on}
            tabIndex={on || (at < 0 && i === 0) ? 0 : -1} disabled={disabled} className="mag-chip" data-on={on || undefined}
            title={o.hint} initial={false}
            animate={{ x: shove, scale: on ? grow : 1 - Math.min(0.06, 0.04 / Math.max(1, Math.abs(far))) * (at < 0 ? 0 : 1) }}
            transition={spring(on ? 520 : 380, 0.8)}
            onClick={() => { if (!on) onChange(o.value); }}>
            {o.label}
          </motion.button>
        );
      })}
    </div>
  );
}
