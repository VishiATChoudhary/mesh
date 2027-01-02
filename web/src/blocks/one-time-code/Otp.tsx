import { forwardRef, useEffect, useId, useImperativeHandle, useRef, useState } from "react";
import { Check } from "../../ui/icons";

/* ══ One-time code ════════════════════════════════════════
   From Bencho's free "One-time code" block (MIT, see ../LICENSE-bencho),
   adapted for Mesh:
   - any length, drawn in groups (Mesh codes are XXXX-XXXX: two groups of
     four letters with a dash between them), letters or digits;
   - the answer is no longer a knob: `onComplete` is asked, and a true
     answer fuses the cells into the capsule, a false one shivers the row
     and drains it;
   - the cells size themselves down on narrow screens;
   - `reset()` from the outside splits the capsule back into empty cells.

   One invisible input over the row, the cells drawn underneath, so paste,
   autofill, backspace and screen readers all just work. The merge is the
   goo filter's: the cells slide together under a blur-and-threshold
   filter and it joins them into one shape. */

function useGoo(blur = 7, cut = 28) {
  /* useId yields ":r0:", legal in an id but not in url(#...) */
  const id = `goo-${useId().replace(/:/g, "")}`;
  const goo = (
    <svg className="liq-defs" aria-hidden="true" focusable="false">
      <defs>
        <filter id={id} x="-50%" y="-50%" width="200%" height="200%" colorInterpolationFilters="sRGB">
          <feGaussianBlur in="SourceGraphic" stdDeviation={blur} result="smear" />
          <feColorMatrix in="smear" type="matrix" values={`1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 ${cut} ${-(cut / 2)}`} />
        </filter>
      </defs>
    </svg>
  );
  return { id, url: `url(#${id})`, goo };
}

const stillness = () =>
  typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

const POP_MS = 260;
const SHAKE_MS = 620;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (a: number, b: number, v: number) => {
  const u = clamp((v - a) / (b - a), 0, 1);
  return u * u * (3 - 2 * u);
};

/* a spring a little under critical: the capsule runs past its size and
   comes back, which is what makes the fuse read as liquid */
const MERGE = (() => {
  const k = 0.075;
  const zeta = 0.42;
  return { k, d: 1 - 2 * zeta * Math.sqrt(k) };
})();

/* cell sizes: roomy, and narrow for phones */
const WIDE = { W: 40, H: 52, G: 8, D: 22 };
const NARROW = { W: 30, H: 44, G: 5, D: 16 };

function useNarrow() {
  const q = "(max-width: 420px)";
  const [narrow, setNarrow] = useState(() => typeof window !== "undefined" && window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setNarrow(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return narrow;
}

export type Phase = "type" | "check" | "ok" | "no";
export type OtpHandle = { reset: () => void; focus: () => void };

export const Otp = forwardRef<OtpHandle, {
  length?: number;
  /* cells per group; a dash is drawn between groups */
  group?: number;
  charset?: "letters" | "digits";
  /* a code to start with, for example from a link */
  initial?: string;
  /* asked when the row is full: true fuses, false shivers */
  onComplete?: (code: string) => Promise<boolean> | boolean;
  /* typed into: lets the page clear its own messages */
  onType?: (code: string) => void;
  okLabel?: string;
  corner?: number;
  label?: string;
  autoFocus?: boolean;
}>(function Otp({
  length = 6,
  group = 0,
  charset = "digits",
  initial = "",
  onComplete,
  onType,
  okLabel = "Verified",
  corner = 12,
  label,
  autoFocus = false,
}, ref) {
  const n = clamp(Math.round(length), 1, 12);
  const narrow = useNarrow();
  const { W, H, G, D } = narrow ? NARROW : WIDE;
  const r = clamp(corner, 0, H / 2);
  /* where cell i sits at rest: a wider gap where one group ends */
  const home = (i: number) => i * (W + G) + (group > 0 ? Math.floor(i / group) * (D - G) : 0);
  const rowW = home(n - 1) + W;
  const still = stillness();
  const CAP = Math.min(rowW, narrow ? 148 : 168);

  const clean = (raw: string) =>
    (charset === "letters" ? raw.toUpperCase().replace(/[^A-Z]/g, "") : raw.replace(/\D/g, "")).slice(0, n);

  const [code, setCode] = useState("");
  const [phase, setPhase] = useState<Phase>("type");
  const [focus, setFocus] = useState(false);
  const input = useRef<HTMLInputElement | null>(null);

  const caret = useRef({ x: W / 2, v: 0 });
  const popAt = useRef<number[]>([]);
  const merge = useRef({ m: 0, v: 0, to: 0 });
  const shook = useRef(0);
  const timers = useRef<number[]>([]);
  const raf = useRef(0);
  const [, setTick] = useState(0);
  const live = useRef({ code, n, home });
  live.current = { code, n, home };

  const later = (fn: () => void, ms: number) => {
    timers.current.push(window.setTimeout(fn, ms));
  };

  /* one loop, running only while something moves */
  const wake = () => {
    if (raf.current) return;
    let prev = 0;
    const tick = (t: number) => {
      const dt = prev ? clamp((t - prev) / 16.67, 0, 2.5) : 1;
      prev = t;
      let busy = false;
      const { code: c, n: count, home: at } = live.current;

      const target = at(Math.min(c.length, count - 1)) + W / 2;
      const k = caret.current;
      if (still) { k.x = target; k.v = 0; }
      else {
        k.v += (target - k.x) * 0.2 * dt;
        k.v *= Math.pow(0.62, dt);
        k.x += k.v * dt;
        if (Math.abs(target - k.x) < 0.05 && Math.abs(k.v) < 0.05) { k.x = target; k.v = 0; }
        else busy = true;
      }

      const mg = merge.current;
      if (mg.m !== mg.to || mg.v !== 0) {
        if (still) { mg.m = mg.to; mg.v = 0; }
        else {
          mg.v += (mg.to - mg.m) * MERGE.k * dt;
          mg.v *= Math.pow(MERGE.d, dt);
          mg.m += mg.v * dt;
          if (Math.abs(mg.to - mg.m) < 0.0008 && Math.abs(mg.v) < 0.0008) { mg.m = mg.to; mg.v = 0; }
          else busy = true;
        }
      }

      if (t - shook.current < SHAKE_MS + 200) busy = true;
      setTick((x) => x + 1);
      if (popAt.current.some((p) => t - p < POP_MS)) busy = true;
      raf.current = busy ? requestAnimationFrame(tick) : 0;
    };
    raf.current = requestAnimationFrame(tick);
  };

  useEffect(() => () => {
    cancelAnimationFrame(raf.current);
    raf.current = 0;
    timers.current.forEach(window.clearTimeout);
  }, []);
  useEffect(() => { wake(); }, [code, n, phase, narrow]);

  const fuse = (to: 0 | 1) => {
    merge.current = { ...merge.current, to };
    wake();
  };

  const reset = () => {
    setCode("");
    setPhase("type");
    fuse(0);
    onType?.("");
    window.setTimeout(() => input.current?.focus(), 0);
  };
  useImperativeHandle(ref, () => ({ reset, focus: () => input.current?.focus() }));

  const submit = async (full: string) => {
    setPhase("check");
    const t0 = performance.now();
    let ok = false;
    try { ok = !!(await onComplete?.(full)); } catch { ok = false; }
    /* a beat of checking even when the answer is instant, so the row breathes once */
    const wait = still ? 0 : Math.max(0, 420 - (performance.now() - t0));
    later(() => {
      if (ok) {
        setPhase("ok");
        fuse(1);
        input.current?.blur();
      } else {
        setPhase("no");
        shook.current = performance.now();
        wake();
        later(() => {
          setCode("");
          setPhase("type");
          input.current?.focus();
        }, SHAKE_MS + n * 45 + 160);
      }
    }, wait);
  };

  const take = (raw: string) => {
    if (phase !== "type") return;
    const next = clean(raw);
    if (!still && next.length > code.length) {
      const t0 = performance.now();
      for (let i = code.length; i < next.length; i++) popAt.current[i] = t0 + (i - code.length) * 45;
      wake();
    }
    setCode(next);
    onType?.(next);
    if (next.length === n) submit(next);
  };

  /* a code from a link fills the row and is checked like a typed one */
  useEffect(() => {
    const first = clean(initial);
    if (!first) { if (autoFocus) input.current?.focus(); return; }
    const t = window.setTimeout(() => take(first), still ? 0 : 280);
    return () => window.clearTimeout(t);
  }, []);

  const now = performance.now();
  const raw = merge.current.m;
  const m = clamp(raw, 0, 1);
  const mid = (rowW - W) / 2;
  const since = now - shook.current;
  const shaking = phase === "no" && since < SHAKE_MS && !still;
  const shake = (i: number) =>
    shaking ? 5 * Math.exp(-since / 190) * Math.sin((since / 1000) * Math.PI * 2 * 10 + i * 0.55) : 0;
  const cellX = (i: number) => mix(home(i), mid, m) + shake(i);
  const pop = (i: number) => {
    const at = popAt.current[i];
    if (at === undefined) return 1;
    const u = (now - at) / POP_MS;
    return u > 0 && u < 1 ? 1 + 0.04 * Math.sin(Math.PI * u) : 1;
  };
  const breath = (i: number) => {
    if (phase !== "check" || still) return pop(i);
    const u = ((now % 900) / 900) * (n + 2) - i;
    return 1 - 0.07 * (u > 0 && u < 2 ? Math.sin((u / 2) * Math.PI) : 0);
  };
  const over = raw - 1;
  const capW = CAP * smooth(0.3, 1, m) * (1 + Math.max(-0.12, over) * 0.9);
  const capSy = 1 - Math.max(-0.12, over) * 0.55;
  const cellR = mix(r, H / 2, smooth(0.15, 0.7, m));
  const typing = phase === "type" && focus;

  const { url, goo } = useGoo(3, 24);
  const dashes = group > 0 ? Array.from({ length: Math.ceil(n / group) - 1 }, (_, k) => home((k + 1) * group) - D / 2) : [];

  return (
    <div className="otp" data-phase={phase} data-focus={focus || undefined}>
      <div className="otp-row" style={{ width: rowW, height: H }}>
        <div className="otp-goo" aria-hidden="true" style={{ filter: still ? undefined : url }}>
          {Array.from({ length: n }, (_, i) => (
            <span
              key={i}
              className="otp-cell"
              style={{
                width: W,
                borderRadius: cellR,
                transform: `translateX(${cellX(i).toFixed(2)}px) scale(${breath(i).toFixed(3)})`,
              }}
            />
          ))}
          {capW > 0.5 && (
            <span
              className="otp-cell"
              style={{
                width: capW,
                borderRadius: H / 2,
                transform: `translateX(${((rowW - capW) / 2).toFixed(2)}px) scaleY(${capSy.toFixed(3)})`,
              }}
            />
          )}
        </div>

        {dashes.map((x, k) => (
          <i key={k} className="otp-dash" aria-hidden="true" style={{ left: x - 5, opacity: 1 - smooth(0, 0.3, m) }} />
        ))}

        {Array.from({ length: n }, (_, i) => {
          const d = code[i];
          const out = phase === "no" && !still ? smooth(0, 1, (since - 300 - (n - 1 - i) * 45) / 220) : 0;
          return (
            <span
              key={i}
              className="otp-slot"
              style={{ width: W, transform: `translateX(${cellX(i).toFixed(2)}px)`, opacity: 1 - smooth(0, 0.45, m) }}
            >
              {d && (
                <span key={`${i}-${d}`} className="otp-digit" style={{ translate: `0 ${(out * 8).toFixed(2)}px`, opacity: 1 - out }}>
                  {d}
                </span>
              )}
            </span>
          );
        })}

        <i
          className="otp-caret"
          data-on={typing && code.length < n && m < 0.08}
          style={{
            transform: `translateX(${(caret.current.x - 1).toFixed(2)}px) scaleX(${(1 + Math.min(5, Math.abs(caret.current.v) * 0.9)).toFixed(3)})`,
          }}
        />

        <span className="otp-ok" aria-hidden={phase === "ok" ? undefined : true} style={{ opacity: smooth(0.72, 1, m), scale: `${mix(0.92, 1, smooth(0.72, 1, m))}` }}>
          <Check size={16} strokeWidth={2.2} aria-hidden="true" />
          {okLabel}
        </span>

        <input
          ref={input}
          className="otp-field"
          value={code}
          onChange={(e) => take(e.target.value)}
          onFocus={() => setFocus(true)}
          onBlur={() => setFocus(false)}
          readOnly={phase === "ok" || phase === "check"}
          inputMode={charset === "digits" ? "numeric" : "text"}
          autoCapitalize="characters"
          autoComplete="one-time-code"
          autoCorrect="off"
          data-1p-ignore
          data-lpignore="true"
          data-bwignore
          data-form-type="other"
          /* room for a pasted code with its dash and spaces */
          maxLength={n + 4}
          aria-label={phase === "ok" ? okLabel : label || `${n}-character code`}
          spellCheck={false}
        />
      </div>
      {goo}
    </div>
  );
});
