import { useState } from "react";

/* ══ Context meter ════════════════════════════════════════
   From Bencho's free "Context meter" block (MIT, see ../LICENSE-bencho),
   adapted for Mesh. Kept: a context window as a field of dots, each
   kind of content filling its own band column by column in its own
   colour, the empty room a faint grid, and pointing at (or focusing) a
   chip lights that kind while the rest fall back. Mesh changes: the
   kinds and counts come from the page, the big number is plain text
   (no odometer, no framer-motion), Compact is gone, and a `trace` is a
   set of dots that light together, which the landing page uses for
   "what an answer reads". On touch a tap sets the kind (no hover to
   fight with); with a mouse, pointing does. */

export type MeterKind = { id: string; name: string; n: number };

export function ContextMeter({ title, kinds, total, trace, traceLabel, cols = 24 }: {
  title: string;
  kinds: MeterKind[];
  /* dots in the field; the room past the kinds is drawn empty */
  total: number;
  /* indices that light together when the trace chip is on */
  trace?: number[];
  traceLabel?: string;
  cols?: number;
}) {
  const [hot, setHot] = useState<string | null>(null);
  const owner: (string | null)[] = [];
  kinds.forEach((k) => { for (let j = 0; j < k.n && owner.length < total; j++) owner.push(k.id); });
  while (owner.length < total) owner.push(null);
  const traced = new Set(trace || []);
  const used = kinds.reduce((a, k) => a + k.n, 0);
  const hotKind = kinds.find((k) => k.id === hot);
  const figure = hot === "trace" ? traced.size : hotKind ? hotKind.n : used;
  const of = hot === "trace" ? (traceLabel || "") : hotKind ? hotKind.name.toLowerCase() : `of ${total} moments`;

  return (
    <div className="ctx" data-hot={hot || undefined} onPointerLeave={(e) => { if (e.pointerType !== "touch") setHot(null); }}>
      <div className="ctx-head"><span className="ctx-title">{title}</span></div>
      <div className="ctx-figure" aria-live="polite">
        <span className="ctx-num">{figure}</span>
        <span className="ctx-of">{of}</span>
      </div>
      <div className="ctx-grid" aria-hidden="true" style={{ gridTemplateColumns: `repeat(${cols}, var(--ctx-dot))`, gridTemplateRows: `repeat(${Math.ceil(total / cols)}, var(--ctx-dot))` }}>
        {owner.map((o, i) => (
          <i key={i} className="ctx-dot" data-kind={o || undefined}
            data-dim={(hot === "trace" ? !traced.has(i) : hot !== null && o !== hot) || undefined}
            data-lit={(hot === "trace" && traced.has(i)) || undefined}
            style={hot === "trace" && traced.has(i) ? { transitionDelay: `${(i % cols) * 14}ms` } : undefined}
            onPointerEnter={(e) => { if (e.pointerType !== "touch") setHot(o); }} />
        ))}
      </div>
      <div className="ctx-chips">
        {kinds.map((k) => (
          <button key={k.id} type="button" className="ctx-chip" data-on={hot === k.id || undefined}
            onPointerEnter={(e) => { if (e.pointerType !== "touch") setHot(k.id); }} onClick={() => setHot(k.id)} onFocus={() => setHot(k.id)} onBlur={() => setHot(null)}>
            <i className="ctx-swatch" data-kind={k.id} />{k.name}
          </button>
        ))}
        {trace && (
          <button type="button" className="ctx-chip ctx-chip-trace" data-on={hot === "trace" || undefined}
            onPointerEnter={(e) => { if (e.pointerType !== "touch") setHot("trace"); }} onFocus={() => setHot("trace")} onBlur={() => setHot(null)}
            onClick={() => setHot("trace")}>
            <i className="ctx-swatch" data-kind="trace" />{traceLabel}
          </button>
        )}
      </div>
    </div>
  );
}
