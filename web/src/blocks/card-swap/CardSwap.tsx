import { type ReactNode, useEffect, useRef } from "react";

/* ══ Card swap ════════════════════════════════════════════
   From Bencho's free "Card swap" block (MIT, see ../LICENSE-bencho),
   adapted for Mesh: the cards are whatever the page passes (no photos),
   the order is held by the page so a list beside the stack can bring
   any card to the front, and each card is a real button. Kept: a stack
   in depth where each card is a step further back and up to the right,
   slanted; press the front card, or drag and fling it, and it goes to
   the back while the rest step forward; a short drag springs back.

   ── A CARD IS ITS SLOT ──────────────────────────────────
   The order is the only state. A slot is a fixed transform, so moving
   a card is changing its slot and letting the transition carry it. The
   stage is flat (no preserve-3d), so the paint order is the z-index: a
   card sent back goes behind at once and travels there behind the rest. */

const STEP_X = 26;
const STEP_Y = 20;
const STEP_Z = 60;

export type SwapCard = { id: string; label: string; node: ReactNode };

const slot = (k: number) => `translate3d(${k * STEP_X}px, ${-k * STEP_Y}px, ${-k * STEP_Z}px) skewY(-4deg)`;

export function CardSwap({ cards, order, onNext }: {
  cards: SwapCard[];
  /* the ids, front first */
  order: string[];
  /* the front card was pressed or flung: the page moves it to the back */
  onNext: () => void;
}) {
  const els = useRef<Record<string, HTMLButtonElement | null>>({});
  const drag = useRef<null | { id: string; pid: number; x: number; y: number; dx: number; dy: number; t: number }>(null);
  const unhook = useRef(() => {});
  useEffect(() => () => unhook.current(), []);

  /* every card back to its slot: no drag survives a swap */
  const settle = () => { for (const el of Object.values(els.current)) if (el) { el.style.transition = ""; el.style.transform = ""; } };
  const next = () => { settle(); onNext(); };

  const grab = (e: React.PointerEvent<HTMLButtonElement>, id: string, front: boolean) => {
    if (!front || drag.current || e.button !== 0 || e.pointerType === "touch") return;
    const el = e.currentTarget;
    drag.current = { id, pid: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, dy: 0, t: performance.now() };
    el.style.transition = "none";
    const rub = (n: number) => 140 * Math.tanh(n / 140);
    const mv = (ev: PointerEvent) => {
      const g = drag.current;
      if (!g || ev.pointerId !== g.pid) return;
      g.dx = ev.clientX - g.x; g.dy = ev.clientY - g.y;
      const x = rub(g.dx), y = rub(g.dy);
      el.style.transform = `${slot(0)} translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${(x * 0.05).toFixed(2)}deg)`;
    };
    const up = (ev: PointerEvent) => {
      const g = drag.current;
      if (!g || ev.pointerId !== g.pid) return;
      drag.current = null;
      unhook.current();
      const far = Math.hypot(g.dx, g.dy);
      const quick = far / Math.max(1, performance.now() - g.t) > 0.6;
      /* a press is handled by the click; a drag far or quick enough sends the card back */
      if (ev.type !== "pointercancel" && (far > 70 || (quick && far > 24))) { skipClick.current = true; next(); return; }
      if (far >= 6) skipClick.current = true;
      settle();
    };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    unhook.current = () => {
      window.removeEventListener("pointermove", mv);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      unhook.current = () => {};
    };
  };
  const skipClick = useRef(false);

  return (
    <div className="csw">
      <div className="csw-stage">
        {cards.map((c) => {
          const k = order.indexOf(c.id);
          const front = k === 0;
          return (
            <button
              key={c.id}
              type="button"
              ref={(el) => { els.current[c.id] = el; }}
              className="csw-card"
              data-front={front || undefined}
              data-depth={k}
              tabIndex={front ? 0 : -1}
              aria-hidden={front ? undefined : true}
              title={front ? "Show the next one" : undefined}
              style={{ zIndex: cards.length - k, ["--t" as string]: slot(k) }}
              onPointerDown={(e) => grab(e, c.id, front)}
              onClick={() => { if (skipClick.current) { skipClick.current = false; return; } if (front) next(); }}
            >
              {c.node}
            </button>
          );
        })}
      </div>
    </div>
  );
}
