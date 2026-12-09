import { useEffect, useRef } from "react";

/* ══ Rolling counter ══════════════════════════════════════
   From Bencho's free "Rolling counter" block (MIT, see ../LICENSE-bencho),
   adapted for Mesh as a read-only number: no buttons and no drag, the
   value comes from the page. What is kept is the odometer: every digit
   is a strip of 0 to 9 behind a window, each column's target is the
   count of whole tens, hundreds... in the value (so 9 to 10 rolls the
   ones forward, never back down through eight digits), one spring per
   column, and the columns start in turn from the ones up so a carry
   reads as a carry. Reduced motion sets the digits without rolling. */

const still = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
type Col = { pos: number; vel: number; target: number; at: number };

export function RollingNumber({ value, places = 2, stagger = 70, label }: { value: number; places?: number; stagger?: number; label?: string }) {
  const v = Math.max(0, Math.round(value));
  const cols = Math.max(places, String(v).length);
  const strips = useRef<(HTMLSpanElement | null)[]>([]);
  /* first paint starts from zero so the number rolls up into place once */
  const state = useRef<Col[]>([]);
  const raf = useRef(0);

  const paint = () => state.current.forEach((c, p) => {
    const el = strips.current[p];
    if (!el) return;
    const m = ((c.pos % 10) + 10) % 10;
    el.style.transform = `translateY(${-m * 10}%)`;
  });

  useEffect(() => {
    while (state.current.length < cols) state.current.push({ pos: 0, vel: 0, target: 0, at: 0 });
    const now = performance.now();
    state.current.forEach((c, p) => { c.target = Math.floor(v / 10 ** p); c.at = now + p * stagger; });
    if (still()) { state.current.forEach((c) => { c.pos = c.target; c.vel = 0; }); paint(); return; }
    cancelAnimationFrame(raf.current);
    let prev = 0;
    const tick = (t: number) => {
      const dt = prev ? Math.min(2.5, (t - prev) / 16.67) : 1;
      prev = t;
      let busy = false;
      for (const c of state.current) {
        if (t < c.at) { busy = true; continue; }
        c.vel += (c.target - c.pos) * 0.16 * dt;
        c.vel *= Math.pow(0.7, dt);
        c.pos += c.vel * dt;
        if (Math.abs(c.target - c.pos) < 0.004 && Math.abs(c.vel) < 0.004) { c.pos = c.target; c.vel = 0; } else busy = true;
      }
      paint();
      raf.current = busy ? requestAnimationFrame(tick) : 0;
    };
    raf.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf.current);
  }, [v, cols, stagger]);

  /* leading zeros are drawn faint, so 07 reads as 7 but the columns keep their width. The reels are hidden from
     screen readers (they would read 0 to 9 per column); the value is said once, as text. */
  return (
    <span className="roll">
      <span className="roll-reels" aria-hidden="true">
      {Array.from({ length: cols }, (_, i) => {
        const p = cols - 1 - i;
        const lead = i < cols - String(v).length;
        return (
          <span key={p} className="roll-win" data-lead={lead || undefined} aria-hidden="true">
            <span className="roll-strip" ref={(el) => { strips.current[p] = el; }}>
              {"0123456789".split("").map((d) => <span key={d}>{d}</span>)}
            </span>
          </span>
        );
      })}
      </span>
      <span className="sr-only">{label ? `${v} ${label}` : String(v)}</span>
    </span>
  );
}
