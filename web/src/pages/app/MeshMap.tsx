import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Orb } from "../../ui/Orb";
import { Kind } from "./bits";
import { mine, pending, reachOf, nameOf, teamsOf, teamsSaid, type Agent, type Level, type Person, type Reach, type State } from "./data";

/* ══ Your mesh ════════════════════════════════════════════
   The Home page's picture of what is true right now, drawn from the hub's own answers:
   - you in the middle, the agents you share on a ring around you;
   - the people you share a team with or trust on an outer ring, each with their own shared agents as small
     satellites, tinted by what you can do with them (see, read, ask);
   - a thread from a person to each of your agents they can reach, coloured and weighted by the level the hub would
     give them (shared team: see; open access or a grant: read or ask);
   - a request waiting on you is a dashed amber thread with a question travelling along it, over and over, until you
     answer it below. That is the only motion, and it means something: somebody is waiting.
   Point at or tab to a person or an agent and the map keeps only their threads and says why each one exists. */

const TONE: Record<Level, string> = { see: "var(--lvl-see)", read: "var(--lvl-read)", ask: "var(--lvl-ask)" };
const WIDTH: Record<Level, number> = { see: 1.2, read: 2, ask: 2.8 };
const still = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

type Pt = { x: number; y: number };
type Node = Pt & { a: number };

/* threads bow away from the middle, so they run round you rather than through you */
function curve(from: Pt, to: Pt, c: Pt, bow = 0.32) {
  const mx = (from.x + to.x) / 2, my = (from.y + to.y) / 2;
  const qx = mx + (mx - c.x) * bow, qy = my + (my - c.y) * bow;
  return `M${from.x.toFixed(1)} ${from.y.toFixed(1)} Q${qx.toFixed(1)} ${qy.toFixed(1)} ${to.x.toFixed(1)} ${to.y.toFixed(1)}`;
}

export function MeshMap({ S }: { S: State }) {
  const box = useRef<HTMLDivElement | null>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => setW(Math.round(el.getBoundingClientRect().width));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const narrow = w > 0 && w < 640;
  const h = narrow ? 470 : 540;
  const [focus, setFocus] = useState<{ kind: "person" | "agent"; id: string } | null>(null);

  const agents = mine(S);
  const people = S.people.filter((p) => !p.you);
  const waiting = pending(S);
  const theirs = useMemo(() => {
    const m = new Map<string, Agent[]>();
    for (const a of S.agents) if (a.level !== "owner") m.set(a.owner, [...(m.get(a.owner) || []), a]);
    return m;
  }, [S.agents]);

  const L = useMemo(() => {
    if (!w) return null;
    /* on a phone the legend sits along the bottom of the card, so the picture keeps clear of it */
    const foot = narrow ? 78 : 0;
    const cx = w / 2, cy = (h - foot) / 2;
    /* an ellipse as wide as the card allows: people on the outside, your agents halfway in */
    const R2x = Math.min(w / 2 - (narrow ? 40 : 110), 400), R2y = (h - foot) / 2 - (narrow ? 46 : 70);
    const R1x = Math.max(narrow ? 92 : 150, R2x * 0.46), R1y = R2y * 0.42;
    /* your agents: evenly round you, the first on the left so two sit either side */
    const ag: Record<string, Node> = {};
    agents.forEach((a, i) => {
      const ang = Math.PI + (i * 2 * Math.PI) / Math.max(1, agents.length);
      ag[a.id] = { x: cx + Math.cos(ang) * R1x, y: cy + Math.sin(ang) * R1y, a: ang };
    });
    /* people: each at the mean bearing of the agents they reach, then spread evenly in that order (fewer crossings) */
    const reach: Record<string, Record<string, Reach>> = {};
    const bearing = people.map((p, k) => {
      reach[p.handle] = Object.fromEntries(agents.map((a) => [a.id, reachOf(S, p, a)]));
      const hit = agents.filter((a) => reach[p.handle][a.id].level);
      if (!hit.length) return { p, b: 10 + k };
      const sx = hit.reduce((s, a) => s + Math.cos(ag[a.id].a), 0), sy = hit.reduce((s, a) => s + Math.sin(ag[a.id].a), 0);
      return { p, b: (Math.atan2(sy, sx) + 2 * Math.PI + Math.PI / 2) % (2 * Math.PI) };
    }).sort((u, v) => u.b - v.b || u.p.handle.localeCompare(v.p.handle));
    const pp: Record<string, Node> = {};
    bearing.forEach(({ p }, i) => {
      const ang = -Math.PI / 2 + (i * 2 * Math.PI) / Math.max(1, bearing.length) + (bearing.length % 2 ? 0 : Math.PI / bearing.length);
      pp[p.handle] = { x: cx + Math.cos(ang) * R2x, y: cy + Math.sin(ang) * R2y, a: ang };
    });
    return { cx, cy, ag, pp, reach };
  }, [w, h, narrow, S]);

  const lit = (person: string, agent?: string) => !focus || (focus.kind === "person" ? focus.id === person : agent === focus.id);
  const fp = focus?.kind === "person" ? people.find((p) => p.handle === focus.id) : null;
  const fa = focus?.kind === "agent" ? agents.find((a) => a.id === focus.id) : null;
  const moving = !still();

  return (
    <div className="map" ref={box} style={{ height: h }} onMouseLeave={() => setFocus(null)}>
      {L && (
        <>
          <svg className="map-svg" width={w} height={h} aria-hidden="true">
            <defs>
              <radialGradient id="map-glow" cx="50%" cy="50%" r="50%">
                <stop offset="0%" style={{ stopColor: "var(--accent)", stopOpacity: 0.1 }} />
                <stop offset="100%" style={{ stopColor: "var(--accent)", stopOpacity: 0 }} />
              </radialGradient>
            </defs>
            <circle cx={L.cx} cy={L.cy} r={Math.min(w, h) * 0.42} fill="url(#map-glow)" />

            {/* your agents hang off you */}
            {agents.map((a) => (
              <line key={a.id} className="map-stem" x1={L.cx} y1={L.cy} x2={L.ag[a.id].x} y2={L.ag[a.id].y} data-dim={focus && !(focus.kind === "agent" && focus.id === a.id) && focus.kind !== "person" ? true : undefined} />
            ))}

            {/* who reaches what */}
            {people.map((p) => agents.map((a) => {
              const r = L.reach[p.handle][a.id];
              if (!r.level) return null;
              return (
                <path key={`${p.handle}-${a.id}`} d={curve(L.pp[p.handle], L.ag[a.id], { x: L.cx, y: L.cy })} className="map-thread" data-level={r.level}
                  data-dim={!lit(p.handle, a.id) || undefined}
                  style={{ stroke: TONE[r.level], strokeWidth: WIDTH[r.level], strokeDasharray: r.level === "see" ? "2 5" : undefined }} />
              );
            }))}

            {/* requests waiting on you: a question travels the thread until you answer */}
            {waiting.map((q, k) => {
              const from = L.pp[q.from.handle];
              const target = agents.find((a) => a.name === q.agentName);
              const to = target ? L.ag[target.id] : { x: L.cx, y: L.cy };
              if (!from) return null;
              const d = curve(from, to, { x: L.cx, y: L.cy }, -0.18);
              return (
                <g key={q.id} className="map-wait" data-dim={!lit(q.from.handle, target?.id) || undefined}>
                  <path d={d} className="map-wait-line" />
                  {moving ? (
                    <circle r={4.5} className="map-q">
                      <animateMotion dur="2.6s" repeatCount="indefinite" path={d} begin={`${k * 0.9}s`} keyPoints="0;1" keyTimes="0;1" calcMode="spline" keySplines="0.45 0 0.2 1" />
                    </circle>
                  ) : (
                    <circle r={4.5} className="map-q" cx={(from.x + to.x) / 2} cy={(from.y + to.y) / 2} />
                  )}
                </g>
              );
            })}

            {/* their agents: satellites, tinted by what you can do with them */}
            {people.map((p) => {
              const n = L.pp[p.handle];
              const list = theirs.get(p.handle) || [];
              return list.map((a, i) => {
                const spread = 0.5, ang = n.a + (i - (list.length - 1) / 2) * spread;
                const d = narrow ? 28 : 36;
                const x = n.x + Math.cos(ang) * d, y = n.y + Math.sin(ang) * d;
                const lv = a.level as Level;
                return (
                  <g key={a.id} data-dim={!lit(p.handle) || undefined} className="map-sat">
                    <line x1={n.x} y1={n.y} x2={x} y2={y} />
                    <circle cx={x} cy={y} r={narrow ? 4.5 : 6} className="map-sat-dot" style={{ fill: TONE[lv] }} />
                  </g>
                );
              });
            })}
          </svg>

          {/* the people and agents themselves are HTML on top: real buttons, crisp type, a focus ring */}
          <div className="map-you" style={{ left: L.cx, top: L.cy }}>
            <Orb seed={S.user.handle} src={S.user.avatar} size={narrow ? 48 : 60} ring label={`You, @${S.user.handle}`} />
            <span className="map-you-name">You</span>
          </div>

          {agents.map((a) => {
            const n = L.ag[a.id];
            return (
              <button key={a.id} type="button" className="map-agent" style={{ left: n.x, top: n.y }}
                data-dim={focus && !(focus.kind === "agent" && focus.id === a.id) && !(focus.kind === "person" && L.reach[focus.id]?.[a.id]?.level) ? true : undefined}
                onMouseEnter={() => setFocus({ kind: "agent", id: a.id })} onFocus={() => setFocus({ kind: "agent", id: a.id })} onBlur={() => setFocus(null)}
                aria-label={`Your agent ${a.name}, ${a.online ? "online" : "offline"}`}>
                <Kind kind={a.kind} />
                <span>{a.name}</span>
                <i className="dot" data-on={a.online || undefined} aria-hidden="true" />
              </button>
            );
          })}

          {people.map((p) => {
            const n = L.pp[p.handle];
            const asks = waiting.filter((q) => q.from.handle === p.handle).length;
            return (
              <button key={p.handle} type="button" className="map-person" style={{ left: n.x, top: n.y }}
                data-dim={!lit(p.handle) && !(focus?.kind === "agent" && L.reach[p.handle][focus.id]?.level) || undefined}
                data-waiting={asks || undefined}
                onMouseEnter={() => setFocus({ kind: "person", id: p.handle })} onFocus={() => setFocus({ kind: "person", id: p.handle })} onBlur={() => setFocus(null)}
                aria-label={`${nameOf(p)}${asks ? `, waiting on you` : ""}`}>
                <Orb seed={p.handle} size={narrow ? 30 : 38} />
                <span className="map-person-name">{narrow ? p.handle : nameOf(p).split(" ")[0]}</span>
              </button>
            );
          })}

          {/* one live region that stays put; only what is inside it changes */}
          <div className="map-panel" role="status" aria-live="polite">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div key={focus ? `${focus.kind}:${focus.id}` : "legend"}
                initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.18 }}>
                {fp ? <PersonPanel S={S} p={fp} reach={L.reach[fp.handle]} theirs={theirs.get(fp.handle) || []} />
                  : fa ? <AgentPanel a={fa} people={people.filter((p) => L.reach[p.handle][fa.id].level)} reach={L.reach} agentId={fa.id} />
                    : <Legend waiting={waiting.length} />}
              </motion.div>
            </AnimatePresence>
          </div>

          {!people.length && (
            <p className="map-alone t-fine">Nobody shares a team with you or trusts you yet. Create a team under Organizations, or ask someone to trust you.</p>
          )}
        </>
      )}
    </div>
  );
}

function Legend({ waiting }: { waiting: number }) {
  return (
    <div className="map-legend">
      {(["see", "read", "ask"] as Level[]).map((l) => (
        <span key={l}><svg width="26" height="8" aria-hidden="true"><line x1="1" y1="4" x2="25" y2="4" style={{ stroke: TONE[l], strokeWidth: WIDTH[l], strokeDasharray: l === "see" ? "2 4" : undefined }} /></svg>can {l}</span>
      ))}
      {waiting > 0 && <span><svg width="26" height="8" aria-hidden="true"><line x1="1" y1="4" x2="25" y2="4" className="map-wait-line" /></svg>waiting on you</span>}
    </div>
  );
}

const why = (r: Reach) => r.via.map((v) => v.kind === "team" ? `you are both on ${teamsSaid(v.teams)}` : v.kind === "open" ? `you opened ${teamsSaid(v.teams)} to ${v.level}` : `your grant on ${v.label}`);

function PersonPanel({ S, p, reach, theirs }: { S: State; p: Person; reach: Record<string, Reach>; theirs: Agent[] }) {
  const agents = mine(S);
  const hits = agents.filter((a) => reach[a.id].level);
  return (
    <div>
      <b className="map-panel-title">{nameOf(p)} <span>@{p.handle}</span></b>
      <p className="map-panel-sub">{[(p.teamIds || []).length ? `On ${teamsSaid(teamsOf(S, p.teamIds))}` : "", p.trusted ? "you trust each other" : "", p.online ? "online" : ""].filter(Boolean).join(", ").replace(/^./, (c) => c.toUpperCase())}</p>
      {hits.length ? (
        <ul className="map-panel-list">
          {hits.map((a) => {
            const r = reach[a.id];
            return <li key={a.id}><i style={{ background: TONE[r.level!] }} /><span>can {r.level} <b>{a.name}</b><small>{why(r).join("; ")}</small></span></li>;
          })}
        </ul>
      ) : <p className="map-panel-sub">Reaches none of your agents.</p>}
      {theirs.length > 0 && (
        <ul className="map-panel-list">
          {theirs.map((a) => <li key={a.id}><i style={{ background: TONE[a.level as Level] }} /><span>you can {a.level} their <b>{a.name}</b></span></li>)}
        </ul>
      )}
    </div>
  );
}

function AgentPanel({ a, people, reach, agentId }: { a: Agent; people: Person[]; reach: Record<string, Record<string, Reach>>; agentId: string }) {
  return (
    <div>
      <b className="map-panel-title">{a.name} <span>{a.address}</span></b>
      {a.summary && <p className="map-panel-sub">{a.summary}</p>}
      {people.length ? (
        <ul className="map-panel-list">
          {people.map((p) => { const r = reach[p.handle][agentId]; return <li key={p.handle}><i style={{ background: TONE[r.level!] }} /><span>{nameOf(p)} <b>can {r.level}</b></span></li>; })}
        </ul>
      ) : <p className="map-panel-sub">Nobody can reach it yet.</p>}
    </div>
  );
}
