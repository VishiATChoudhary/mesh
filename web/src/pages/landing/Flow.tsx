import { type CSSProperties, useEffect, useRef, useState } from "react";
import { AnimatePresence, MotionConfig, animate, motion, useMotionValue, useTransform, type MotionValue } from "framer-motion";
import { Check, EyeOff, Lock, Pause, Play, RotateCcw, ScrollText, ShieldCheck } from "lucide-react";
import { Logo } from "./bits";

/* ══ The Kaan story, as it happens ════════════════════════
   You ask Kaan's agent whether he is already on invoices. The question travels to his Mesh as a lit packet, stops
   at the gate that checks you have access, and reaches his agent. His agent forks a copy (it slides out from under
   his session on a dotted fork) and keeps working. The copy reads up: his session's lines stream down the fork into
   it. Before anything leaves, a secret it read is scrubbed out in front of you. Only then does the return edge
   appear (owner's rule: the answer path shows at the last step, not before), the answer travels back through the
   redaction and log gates, and lands as a reply under your agent.

   One integer, `phase`, is the whole state; every part of the picture is a function of it, so a step button can
   jump anywhere and the loop is a list of how long each phase lasts. The board has two layouts in board units,
   wide and tall; both are drawn and a container query picks one, so the prerendered HTML is right on any screen
   before JavaScript runs. Prerendered and under reduced motion it shows the last phase: everything, readable. */

type Pt = [number, number];
type Curve = [Pt, Pt, Pt, Pt];
type Box = [number, number, number, number];
type Layout = {
  W: number; H: number;
  a: Box; b: Box; c: Box; q: Box; ans: Box;
  still: Pt; fork: Pt;
  Q: Curve; F: Curve; R: Curve;
};

const WIDE: Layout = {
  W: 1000, H: 540,
  q: [30, 118, 250, 0], a: [30, 186, 250, 150], ans: [30, 362, 330, 0],
  b: [700, 40, 270, 160], c: [700, 300, 270, 214],
  still: [712, 12], fork: [848, 238],
  Q: [[280, 236], [470, 236], [510, 120], [700, 120]],
  F: [[835, 200], [835, 236], [835, 264], [835, 300]],
  R: [[700, 430], [560, 430], [520, 418], [360, 418]],
};
const TALL: Layout = {
  W: 360, H: 880,
  q: [16, 0, 250, 0], a: [16, 52, 214, 140], ans: [16, 250, 222, 0],
  b: [124, 428, 222, 140], c: [124, 650, 222, 214],
  still: [134, 402], fork: [248, 596],
  Q: [[230, 122], [310, 122], [235, 280], [235, 428]],
  F: [[235, 568], [235, 596], [235, 622], [235, 650]],
  R: [[124, 757], [30, 757], [20, 560], [70, 400]],
};
const LAYOUTS = { wide: WIDE, tall: TALL };

const at = ([p0, p1, p2, p3]: Curve, t: number): Pt => {
  const u = 1 - t;
  const f = (i: 0 | 1) => u * u * u * p0[i] + 3 * u * u * t * p1[i] + 3 * u * t * t * p2[i] + t * t * t * p3[i];
  return [f(0), f(1)];
};
const d = (c: Curve) => `M${c[0].join(" ")} C ${c[1].join(" ")}, ${c[2].join(" ")}, ${c[3].join(" ")}`;
const pc = (n: number, of: number) => `${((n / of) * 100).toFixed(3)}%`;

/* where an element sits in both layouts, as custom properties the stylesheet picks between */
function spot(key: "a" | "b" | "c" | "q" | "ans"): CSSProperties {
  const v: Record<string, string> = {};
  (["wide", "tall"] as const).forEach((n, i) => {
    const L = LAYOUTS[n], [x, y, w, h] = L[key], s = i ? "2" : "";
    v[`--l${s}`] = pc(x, L.W); v[`--t${s}`] = pc(y, L.H); v[`--w${s}`] = pc(w, L.W); v[`--h${s}`] = h ? pc(h, L.H) : "auto";
  });
  return v as CSSProperties;
}
function point(get: (L: Layout) => Pt): CSSProperties {
  const v: Record<string, string> = {};
  (["wide", "tall"] as const).forEach((n, i) => {
    const L = LAYOUTS[n], [x, y] = get(L), s = i ? "2" : "";
    v[`--l${s}`] = pc(x, L.W); v[`--t${s}`] = pc(y, L.H);
  });
  return v as CSSProperties;
}

/* the gates sit on the edges at these points of each curve */
const GQ = 0.5, GR = 0.25, GL = 0.72;

/* how long each phase lasts, in ms; the last one is the pause on the finished picture before it starts again */
const DUR = [600, 900, 850, 900, 650, 450, 1200, 750, 750, 1000, 1000, 850, 800, 5600];
const END = DUR.length - 1;
const STEP_OF = (p: number) => (p <= 5 ? 0 : p === 6 ? 1 : p <= 9 ? 2 : 3);
const STEP_END = [5, 6, 9, END];
const STEP_START = [0, 6, 7, 10];
const STEP_MS = [0, 1, 2, 3].map((s) => DUR.slice(STEP_START[s], (STEP_END[s] === END ? END : STEP_END[s] + 1)).reduce((a, b) => a + b, 0));

export const STEPS = [
  { title: "You ask Kaan's Mesh", body: "“Is Kaan already working on this?” It goes through only if Kaan gave you access." },
  { title: "Kaan's agent spawns a copy", body: "A child of his session. Read only, no tools: it can't run commands or touch files." },
  { title: "The copy reads up", body: "It catches up on Kaan's session first, so it knows what he did a minute ago." },
  { title: "The answer comes back", body: "Through the copy, with secrets redacted and the answer logged. Kaan kept working." },
];

const EASE = [0.22, 1, 0.36, 1] as const;

export default function Flow() {
  const [phase, setPhase] = useState(END);
  const [playing, setPlaying] = useState(false);
  const [seen, setSeen] = useState(false);
  const [lap, setLap] = useState(0);
  const [still, setStill] = useState(false);
  const box = useRef<HTMLDivElement | null>(null);
  const qp = useMotionValue(1);
  const rp = useMotionValue(1);

  /* start the story the first time the board is well in view, coming down the page; pause it whenever it scrolls
     away. It never blanks the finished picture for someone who has already used the steps, or who meets the board
     coming up from below (they scrolled past it): for them the replay button starts it. */
  const touched = useRef(false);
  useEffect(() => {
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    setStill(reduce.matches);
    const el = box.current;
    if (!el) return;
    let first = true;
    const io = new IntersectionObserver(([e]) => {
      setSeen(e.isIntersecting);
      if (!e.isIntersecting || !first) return;
      first = false;
      const fromBelow = e.boundingClientRect.top < 0;
      if (!reduce.matches && !touched.current && !fromBelow) { setPhase(0); setPlaying(true); }
    }, { threshold: 0.4 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!playing || !seen) return;
    const id = window.setTimeout(() => {
      setPhase((p) => (p === END ? 0 : p + 1));
      if (phase === END) setLap((n) => n + 1);
    }, DUR[phase]);
    return () => window.clearTimeout(id);
  }, [phase, playing, seen]);

  /* the packets: each edge has a progress from 0 to 1 that the phases move along */
  useEffect(() => {
    if (!playing) { qp.set(1); rp.set(1); return; }
    const go = (v: MotionValue<number>, to: number, s: number) => animate(v, to, { duration: s, ease: [0.45, 0, 0.25, 1] });
    if (phase === 2) { qp.set(0); const a = go(qp, GQ, 0.8); return () => a.stop(); }
    if (phase === 4) { const a = go(qp, 1, 0.6); return () => a.stop(); }
    if (phase === 11) { rp.set(0); const a = go(rp, GR, 0.75); return () => a.stop(); }
    if (phase === 12) { const a = go(rp, GL, 0.7); return () => a.stop(); }
    if (phase === 13) { const a = go(rp, 1, 0.45); return () => a.stop(); }
  }, [phase, playing, qp, rp]);

  const step = STEP_OF(phase);
  const jump = (s: number) => { touched.current = true; setPlaying(false); setPhase(STEP_END[s]); };
  const replay = () => { touched.current = true; setPhase(0); setLap((n) => n + 1); setPlaying(true); };

  const has = (p: number) => phase >= p;
  const qPacket = playing && phase >= 2 && phase <= 4;
  const rPacket = playing && phase >= 11 && phase <= 12;
  const gate = (pass: boolean, check = false) => (pass ? "pass" : check ? "check" : "wait");

  return (
    <MotionConfig reducedMotion="user" transition={{ duration: 0.5, ease: EASE }}>
      <div className="fl" ref={box}>
        <div className="fl-stage">
          <div className="fl-board" role="img" aria-label="While you work on invoices, your agent asks Kaan's agent whether Kaan is already working on this. The question passes an access check. Kaan's agent spawns a read-only copy, which catches up on Kaan's session; a secret it read is redacted, and the answer comes back to you, logged, while Kaan's agent keeps working.">
            {(["wide", "tall"] as const).map((n) => {
              const L = LAYOUTS[n];
              return (
                <svg key={n} className={`fl-svg fl-svg-${n}`} viewBox={`0 0 ${L.W} ${L.H}`} aria-hidden="true">
                  <defs>
                    <path id={`fl-f-${n}`} d={d(L.F)} />
                  </defs>
                  {/* the question's edge, the fork, and (last step only) the way back */}
                  <motion.path className="fl-edge" data-on={(phase >= 2 && phase <= 4) || undefined} d={d(L.Q)}
                    initial={false} animate={{ pathLength: has(2) ? 1 : 0, opacity: has(2) ? 1 : 0 }} transition={{ duration: 0.7, ease: EASE }} />
                  <motion.path className="fl-edge fl-edge-fork" data-on={(phase >= 6 && phase <= 9) || undefined} d={d(L.F)}
                    initial={false} animate={{ pathLength: has(6) ? 1 : 0, opacity: has(6) ? 1 : 0 }} transition={{ duration: 0.5, ease: EASE }} />
                  <motion.path className="fl-edge fl-edge-back" data-on={(phase >= 11 && phase <= 13 && playing) || undefined} d={d(L.R)}
                    initial={false} animate={{ pathLength: has(11) ? 1 : 0, opacity: has(11) ? 1 : 0 }} transition={{ duration: 0.6, ease: EASE }} />
                  {/* the copy reading up: lines of Kaan's session running down the fork */}
                  {playing && phase >= 7 && phase <= 9 && [0, 0.33, 0.66].map((b) => (
                    <rect key={b} className="fl-sync" x={-7} y={-2} width={14} height={4} rx={2}>
                      <animateMotion dur="1s" begin={`${b}s`} repeatCount="indefinite" rotate="auto"><mpath href={`#fl-f-${n}`} /></animateMotion>
                    </rect>
                  ))}
                  <Packet curve={L.Q} p={qp} on={qPacket} />
                  <Packet curve={L.R} p={rp} on={rPacket} back leave={0.45} />
                </svg>
              );
            })}

            {/* your agent, and the question it sends */}
            <motion.div className="fl-bub fl-ask" style={spot("q")} initial={false}
              animate={{ opacity: has(1) ? 1 : 0, y: has(1) ? 0 : 8, scale: has(1) ? 1 : 0.96 }}>
              Is Kaan already working on this?
            </motion.div>
            <div className="fl-card" style={spot("a")} data-you>
              <div className="fl-hd"><Logo name="codex" /><span className="fl-st"><i data-busy />Working</span></div>
              <b>Your agent</b><small>Codex · invoices</small>
              <Bars />
            </div>

            {/* Kaan's agent never stops */}
            <motion.span className="fl-tag" style={point((L) => L.still)} initial={false} animate={{ opacity: has(6) ? 1 : 0 }}>
              still working
            </motion.span>
            <div className="fl-card" style={spot("b")}>
              <div className="fl-hd"><Logo name="claude" /><span className="fl-st"><i data-busy />Working</span></div>
              <b>Kaan's agent</b><small>Claude Code · billing</small>
              <Bars />
              <AnimatePresence>
                {phase === 5 && playing && (
                  <motion.span key={lap} className="fl-ping" initial={{ opacity: 0.7, scale: 1 }} animate={{ opacity: 0, scale: 1.12 }} exit={{ opacity: 0 }} transition={{ duration: 0.8 }} />
                )}
              </AnimatePresence>
            </div>

            {/* the copy: slides out from under Kaan's session, reads up, and a secret it read is scrubbed */}
            <motion.span className="fl-tag fl-tag-fork" style={point((L) => L.fork)} initial={false} animate={{ opacity: has(6) ? 1 : 0 }}>
              {has(7) && phase <= 9 ? "reading up" : "fork"}
            </motion.span>
            <motion.div className="fl-card fl-copy" style={spot("c")} initial={false}
              animate={has(6) ? { opacity: 1, y: "0%", scale: 1 } : { opacity: 0, y: "-46%", scale: 0.92 }}
              transition={{ type: "spring", stiffness: 210, damping: 26 }}>
              <div className="fl-hd"><Logo name="claude" /><span className="fl-st"><i />Copy</span></div>
              <b>Copy of Kaan's agent</b>
              <span className="fl-lock"><Lock aria-hidden="true" />read only, no tools</span>
              <div className="fl-log">
                <Line on={has(7)} k="edit" v={<>src/exports/pdf.ts</>} />
                <Line on={has(8)} k="todo" v={<>CSV export, not started</>} />
                <Line on={has(9)} k="env" v={<>STRIPE_KEY=<Secret scrub={has(10)} /></>} />
              </div>
            </motion.div>

            {/* the gates on the edges */}
            <Gate style={point((L) => at(L.Q, GQ))} shown={has(2)} state={gate(has(4), phase === 3)} icon={<ShieldCheck />}>
              {phase === 3 ? "Checking access" : "You have access"}
            </Gate>
            <Gate style={point((L) => at(L.R, GR))} shown={has(11)} state={gate(has(12))} icon={<EyeOff />}>Secrets redacted</Gate>
            <Gate style={point((L) => at(L.R, GL))} shown={has(11)} state={gate(has(13))} icon={<ScrollText />}>Logged</Gate>

            {/* and the answer, under your agent */}
            <motion.div className="fl-bub fl-ans" style={spot("ans")} initial={false}
              animate={{ opacity: has(13) ? 1 : 0, y: has(13) ? 0 : 10 }} transition={{ duration: 0.5, ease: EASE, delay: playing && phase === 13 ? 0.4 : 0 }}>
              Yes. Kaan started PDF invoice exports this morning in <code>src/exports</code>. CSV isn't started.
              <small>from Kaan's session, 1 min old</small>
            </motion.div>
          </div>
        </div>

        <div className="fl-steps-row">
          <ol className="fl-steps">
            {STEPS.map((s, i) => (
              <li key={s.title} aria-current={step === i ? "step" : undefined}>
                <button type="button" onClick={() => jump(i)}>
                  <span className="fl-bar" aria-hidden="true">
                    {step === i && (
                      <motion.i key={`${lap}-${i}-${playing}`} initial={{ scaleX: playing && !still ? 0 : 1 }} animate={{ scaleX: 1 }}
                        transition={{ duration: playing && !still ? STEP_MS[i] / 1000 : 0, ease: "linear" }} />
                    )}
                  </span>
                  <span className="fl-n">{String(i + 1).padStart(2, "0")}</span>
                  <b>{s.title}</b>
                  <span className="fl-body">{s.body}</span>
                </button>
              </li>
            ))}
          </ol>
          <button type="button" className="fl-play" onClick={() => { touched.current = true; if (playing) setPlaying(false); else if (phase === END) replay(); else setPlaying(true); }}
            aria-label={playing ? "Pause the story" : phase === END ? "Play the story from the start" : "Play the story"}>
            {playing ? <Pause aria-hidden="true" /> : phase === END ? <RotateCcw aria-hidden="true" /> : <Play aria-hidden="true" />}
          </button>
        </div>
      </div>
    </MotionConfig>
  );
}

function Packet({ curve, p, on, back, leave = 0 }: { curve: Curve; p: MotionValue<number>; on: boolean; back?: boolean; leave?: number }) {
  const x = useTransform(p, (t) => at(curve, t)[0]);
  const y = useTransform(p, (t) => at(curve, t)[1]);
  return (
    <motion.g className="fl-pk" data-back={back || undefined} style={{ x, y }} initial={false} animate={{ opacity: on ? 1 : 0 }} transition={{ duration: 0.2, delay: on ? 0 : leave }}>
      <circle r={13} className="fl-pk-halo" />
      <circle r={6} className="fl-pk-core" />
    </motion.g>
  );
}

function Gate({ style, shown, state, icon, children }: { style: CSSProperties; shown: boolean; state: "wait" | "check" | "pass"; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <motion.span className="fl-gate" data-state={state} style={style} initial={false}
      animate={{ opacity: shown ? 1 : 0, scale: state === "pass" ? 1 : 0.94 }} transition={{ type: "spring", stiffness: 420, damping: 24 }}>
      <span className="fl-gate-i">{state === "pass" ? <Check strokeWidth={3} aria-hidden="true" /> : icon}{state === "check" && <i className="fl-scan" />}</span>
      {children}
    </motion.span>
  );
}

function Line({ on, k, v }: { on: boolean; k: string; v: React.ReactNode }) {
  return (
    <motion.span className="fl-line" initial={false} animate={{ opacity: on ? 1 : 0, x: on ? 0 : -6 }} transition={{ duration: 0.35 }}>
      <em>{k}</em><span>{v}</span>
    </motion.span>
  );
}

/* the secret: readable until it is scrubbed, then a redaction bar wipes across it from the left and stays, labelled.
   The bar is hidden outright (not only squashed to nothing) until the scrub starts. */
function Secret({ scrub }: { scrub: boolean }) {
  return (
    <span className="fl-secret" data-scrubbed={scrub || undefined}>
      <span className="fl-secret-v">sk_live_51Hq8</span>
      <motion.span className="fl-secret-bar" initial={false}
        animate={scrub ? { scaleX: 1, opacity: 1, visibility: "visible" } : { scaleX: 0, opacity: 0, transitionEnd: { visibility: "hidden" } }}
        transition={{ duration: scrub ? 0.6 : 0.2, ease: [0.65, 0, 0.35, 1] }}>
        <motion.span initial={false} animate={{ opacity: scrub ? 1 : 0 }} transition={{ delay: scrub ? 0.45 : 0, duration: 0.25 }}>redacted</motion.span>
      </motion.span>
    </span>
  );
}

function Bars() {
  return <span className="fl-ctx" aria-hidden="true"><i style={{ width: "82%" }} /><i style={{ width: "56%" }} /><i style={{ width: "70%" }} /></span>;
}
