import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";

/* ══ The living mesh ══════════════════════════════════════
   A backdrop that draws what Mesh is: people (the lit orbs), each with
   one to three agents (the small dots around them), joined to the
   people near them. Every so often a question travels along one of
   those threads, coloured by the level it was asked at (see, read,
   ask), and the person it reaches answers with a ripple.

   It is calm on purpose: nothing drifts, one question at a time is in
   flight, and with reduced motion it is a still picture. The middle is
   masked away, so whatever the page puts there sits on a clear field.
   Positions come from a seeded random walk, so the picture is the same
   on every visit and only changes when the window does. */

type Person = { x: number; y: number; r: number; tone: Tone; agents: { x: number; y: number }[] };
type Tone = "accent" | "see" | "read" | "ask";
type Edge = { a: number; b: number };
type Pulse = { id: number; edge: Edge; flip: boolean; tone: Tone };

const TONES: Tone[] = ["accent", "read", "see", "ask", "read", "accent"];
const COLOR: Record<Tone, string> = { accent: "var(--accent)", see: "var(--lvl-see)", read: "var(--lvl-read)", ask: "var(--lvl-ask)" };
const LEVEL_TONES: Tone[] = ["see", "read", "ask", "ask", "read"];

function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function build(w: number, h: number, clear: { w: number; h: number }) {
  const band = Math.min(250, h * 0.3);
  const rand = rng(7 + Math.round(w / 200) * 31 + Math.round(h / 200));
  const cell = w < 600 ? 100 : 176;
  const people: Person[] = [];
  const cx = w / 2, cy = h / 2;
  for (let gy = -1; gy * cell < h + cell; gy++) {
    for (let gx = -1; gx * cell < w + cell; gx++) {
      if (rand() < 0.36) continue;
      const x = gx * cell + cell / 2 + (rand() - 0.5) * cell * 0.7;
      const y = gy * cell + cell / 2 + (rand() - 0.5) * cell * 0.7;
      /* keep the middle clear for the page, and the brand in the corner */
      if (Math.abs(x - cx) < clear.w / 2 && Math.abs(y - cy) < clear.h / 2) continue;
      if (x < 210 && y < 90) continue;
      /* a phone has no sides: the mesh is a band across the top */
      if (w < 600 && y > band) continue;
      const r = 7 + rand() * 8;
      const tone = TONES[Math.floor(rand() * TONES.length)];
      const agents = Array.from({ length: 1 + Math.floor(rand() * 3) }, () => {
        const a = rand() * Math.PI * 2, d = r + 12 + rand() * 12;
        return { x: x + Math.cos(a) * d, y: y + Math.sin(a) * d };
      });
      people.push({ x, y, r, tone, agents });
    }
  }
  const edges: Edge[] = [];
  const seen = new Set<string>();
  people.forEach((p, i) => {
    people
      .map((q, j) => ({ j, d: Math.hypot(p.x - q.x, p.y - q.y) }))
      .filter((o) => o.j !== i && o.d < cell * 1.6)
      .sort((u, v) => u.d - v.d)
      .slice(0, 2)
      .forEach(({ j }) => {
        const k = i < j ? `${i}-${j}` : `${j}-${i}`;
        if (!seen.has(k)) { seen.add(k); edges.push({ a: Math.min(i, j), b: Math.max(i, j) }); }
      });
  });
  return { people, edges };
}

const still = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

export function MeshField({ clear = { w: 520, h: 560 }, every = 1700 }: { clear?: { w: number; h: number }; every?: number }) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const fit = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  const narrow = size.w < 600;
  const room = narrow ? { w: 0, h: 0 } : clear;
  const { people, edges } = useMemo(() => build(size.w, size.h, room), [size.w, size.h, room.w, room.h]);

  /* one question in flight at a time, and a ripple where it lands */
  const [pulse, setPulse] = useState<Pulse | null>(null);
  const [landed, setLanded] = useState<{ id: number; i: number; tone: Tone } | null>(null);
  useEffect(() => {
    if (still() || !edges.length) return;
    let n = 0;
    const rand = rng(99);
    const fire = () => {
      const edge = edges[Math.floor(rand() * edges.length)];
      setPulse({ id: ++n, edge, flip: rand() < 0.5, tone: LEVEL_TONES[Math.floor(rand() * LEVEL_TONES.length)] });
    };
    const first = window.setTimeout(fire, 900);
    const t = window.setInterval(fire, every);
    return () => { window.clearTimeout(first); window.clearInterval(t); };
  }, [edges, every]);

  if (!size.w) return null;
  const from = pulse ? people[pulse.flip ? pulse.edge.b : pulse.edge.a] : null;
  const to = pulse ? people[pulse.flip ? pulse.edge.a : pulse.edge.b] : null;
  const toIndex = pulse ? (pulse.flip ? pulse.edge.a : pulse.edge.b) : -1;

  return (
    <svg className="meshfield" width={size.w} height={size.h} viewBox={`0 0 ${size.w} ${size.h}`} aria-hidden="true" focusable="false"
      data-narrow={narrow || undefined}>
      <defs>
        {(["accent", "see", "read", "ask"] as Tone[]).map((t) => (
          <radialGradient key={t} id={`mf-${t}`} cx="34%" cy="28%" r="80%">
            <stop offset="0%" style={{ stopColor: `color-mix(in srgb, ${COLOR[t]} 45%, #fff)` }} />
            <stop offset="100%" style={{ stopColor: COLOR[t] }} />
          </radialGradient>
        ))}
      </defs>

      <g className="mf-threads">
        {edges.map((e, k) => (
          <line key={k} x1={people[e.a].x} y1={people[e.a].y} x2={people[e.b].x} y2={people[e.b].y} />
        ))}
      </g>

      {pulse && from && to && (
        <motion.line
          key={`hl-${pulse.id}`}
          x1={from.x} y1={from.y} x2={to.x} y2={to.y}
          className="mf-lit"
          style={{ stroke: COLOR[pulse.tone] }}
          initial={{ pathLength: 0, opacity: 0.9 }}
          animate={{ pathLength: 1, opacity: [0.9, 0.9, 0] }}
          transition={{ duration: 1.5, ease: [0.45, 0, 0.2, 1], opacity: { duration: 1.6, times: [0, 0.75, 1] } }}
        />
      )}

      <g className="mf-agents">
        {people.map((p, i) => p.agents.map((a, k) => (
          <g key={`${i}-${k}`}>
            <line x1={p.x} y1={p.y} x2={a.x} y2={a.y} />
            <circle cx={a.x} cy={a.y} r={2.6} />
          </g>
        )))}
      </g>

      <g className="mf-people">
        {people.map((p, i) => (
          <circle key={i} cx={p.x} cy={p.y} r={p.r} fill={`url(#mf-${p.tone})`} />
        ))}
      </g>

      <AnimatePresence>
        {pulse && from && to && (
          <motion.circle
            key={`q-${pulse.id}`}
            r={4}
            style={{ fill: COLOR[pulse.tone] }}
            initial={{ cx: from.x, cy: from.y, opacity: 0 }}
            animate={{ cx: to.x, cy: to.y, opacity: [0, 1, 1, 0] }}
            transition={{ duration: 1.5, ease: [0.45, 0, 0.2, 1], opacity: { duration: 1.5, times: [0, 0.12, 0.85, 1] } }}
            onAnimationComplete={() => setLanded({ id: pulse.id, i: toIndex, tone: pulse.tone })}
          />
        )}
      </AnimatePresence>

      {landed && people[landed.i] && (
        <motion.circle
          key={`r-${landed.id}`}
          cx={people[landed.i].x}
          cy={people[landed.i].y}
          className="mf-ripple"
          style={{ stroke: COLOR[landed.tone] }}
          initial={{ r: people[landed.i].r, opacity: 0.7 }}
          animate={{ r: people[landed.i].r + 18, opacity: 0 }}
          transition={{ duration: 1.1, ease: [0.22, 1, 0.36, 1] }}
        />
      )}
    </svg>
  );
}
