import { useEffect, useRef } from "react";

/* The backdrop of the sign-in pages: the same dithered dot field as the landing page's hero. People are dense
   clusters of square dots in an ordered (Bayer) dither over a faint terrain, joined by dashed threads; now and
   then a question travels one thread and the cluster it reaches lights up. One canvas, one ink colour. */

type Node = { x: number; y: number; r: number };
type Dot = { x: number; y: number; a: number; ph: number };

/* x and y as fractions of the window, r in px: around the edges, so the middle stays clear for the card */
const WIDE: [number, number, number][] = [
  [0.12, 0.24, 84], [0.5, 0.05, 46], [0.87, 0.19, 92], [0.89, 0.7, 80], [0.67, 0.93, 56], [0.31, 0.91, 50], [0.09, 0.76, 86],
];
/* a phone shows only the band above the card: x as a fraction, y in px */
const NARROW: [number, number, number][] = [[0.14, 66, 40], [0.52, 118, 30], [0.86, 58, 44], [0.3, 190, 26], [0.74, 186, 30]];
const LINKS_WIDE = [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 0]];
const LINKS_NARROW = [[0, 1], [1, 2], [1, 3], [1, 4]];
const MARKS = [[0.26, 0.52], [0.74, 0.5], [0.95, 0.93], [0.04, 0.96], [0.58, 0.12]];
const BAYER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]];
const LIFT = 40; // how far a thread bows upward

function hash(i: number, j: number) {
  let h = (Math.imul(i | 0, 374761393) + Math.imul(j | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function vnoise(x: number, y: number) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, s = (t: number) => t * t * (3 - 2 * t);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1), u = s(xf), v = s(yf);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
const along = (A: Node, C: Node, t: number) => {
  const mx = (A.x + C.x) / 2, my = (A.y + C.y) / 2 - LIFT, u = 1 - t;
  return { x: u * u * A.x + 2 * u * t * mx + t * t * C.x, y: u * u * A.y + 2 * u * t * my + t * t * C.y };
};
const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

export function MeshField({ every = 3400 }: { every?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const cv = ref.current;
    const g = cv?.getContext("2d");
    if (!cv || !g) return;
    const base = document.createElement("canvas");
    const bg = base.getContext("2d")!;
    const still = !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    let W = 0, H = 0, dpr = 1, S = 2.2, ink = "237, 237, 235";
    let pts: Node[] = [], links: number[][] = [], twinkle: Dot[] = [], near: [Dot, number][][] = [];
    /* the question on its way: which thread, which way, and when it left */
    let trip: { from: number; to: number; at: number } | null = null;

    function build() {
      W = window.innerWidth; H = window.innerHeight; dpr = Math.min(window.devicePixelRatio || 1, 2);
      ink = getComputedStyle(document.documentElement).getPropertyValue("--ink-rgb").trim() || ink;
      const narrow = W < 600;
      cv!.toggleAttribute("data-narrow", narrow);
      cv!.width = base.width = Math.round(W * dpr); cv!.height = base.height = Math.round(H * dpr);
      pts = narrow ? NARROW.map(([x, y, r]) => ({ x: x * W, y, r })) : WIDE.map(([x, y, r]) => ({ x: x * W, y: y * H, r }));
      links = narrow ? LINKS_NARROW : LINKS_WIDE;
      const P = narrow ? 5 : 6;
      S = narrow ? 2 : 2.2;
      twinkle = []; near = pts.map(() => []); trip = null;
      bg.setTransform(dpr, 0, 0, dpr, 0, 0); bg.clearRect(0, 0, W, H); bg.fillStyle = `rgb(${ink})`;
      for (let y = P / 2; y < H; y += P) {
        for (let x = P / 2; x < W; x += P) {
          const gx = Math.round(x / P), gy = Math.round(y / P);
          let d = 0, ni = -1, nd = 1e9;
          pts.forEach((p, k) => {
            const dx = x - p.x, dy = y - p.y, q = dx * dx + dy * dy, dist = Math.sqrt(q);
            d += Math.exp(-q / (p.r * p.r));
            if (dist < 2.2 * p.r && dist < nd) { nd = dist; ni = k; }
          });
          const land = vnoise(x / 210 + 4, y / 150 + 7) * 0.55 + vnoise(x / 70, y / 60) * 0.3 + vnoise(x / 22, y / 20) * 0.15;
          const terrain = Math.min(0.8, Math.max(0, land - 0.56) * 4);
          const v = Math.min(1, d * (0.6 + 1.1 * vnoise(x / 34 + 9, y / 30 + 3)) + terrain);
          if (v > (BAYER[gy & 3][gx & 3] + 0.5) / 16) {
            const dot = { x, y, a: (0.17 + 0.75 * Math.min(1, d * 1.3)) * (0.7 + 0.3 * hash(gy, gx)), ph: hash(gx, gy + 11) * 6.283 };
            if (ni >= 0) near[ni].push([dot, nd]);
            if (hash(gx + 7, gy + 3) > 0.88) twinkle.push(dot);
            else { bg.globalAlpha = dot.a; bg.fillRect(x - S / 2, y - S / 2, S, S); }
          } else if (hash(gx, gy) > 0.985) { bg.globalAlpha = 0.12; bg.fillRect(x - 1, y - 1, 1.6, 1.6); }
        }
      }
      if (!narrow) {
        bg.globalAlpha = 0.28; bg.strokeStyle = `rgb(${ink})`; bg.lineWidth = 1;
        for (const [fx, fy] of MARKS) {
          const x = Math.round(fx * W) + 0.5, y = Math.round(fy * H) + 0.5;
          bg.beginPath(); bg.moveTo(x - 4, y); bg.lineTo(x + 4, y); bg.moveTo(x, y - 4); bg.lineTo(x, y + 4); bg.stroke();
        }
      }
      render(performance.now());
    }

    function render(now: number) {
      if (!W) return;
      g!.setTransform(dpr, 0, 0, dpr, 0, 0); g!.globalAlpha = 1; g!.clearRect(0, 0, W, H); g!.drawImage(base, 0, 0, W, H);
      const age = trip ? now - trip.at : -1;
      const pulse = age >= 0 && age < 1150 ? ease(age / 1150) : -1;
      const ripple = age >= 1150 && age < 2650 ? (age - 1150) / 1500 : -1;
      const glow = age >= 1150 ? 0.3 * Math.max(0, 1 - (age - 1150) / 3000) : 0;

      g!.lineWidth = 1; g!.strokeStyle = g!.fillStyle = `rgb(${ink})`;
      for (const [a, b] of links) {
        const lit = !!trip && pulse >= 0 && ((a === trip.from && b === trip.to) || (a === trip.to && b === trip.from));
        g!.globalAlpha = lit ? 0.5 : 0.16; g!.setLineDash(lit ? [] : [3, 4]);
        const A = pts[a], C = pts[b];
        g!.beginPath(); g!.moveTo(A.x, A.y); g!.quadraticCurveTo((A.x + C.x) / 2, (A.y + C.y) / 2 - LIFT, C.x, C.y); g!.stroke();
      }
      g!.setLineDash([]);
      for (const d of twinkle) {
        g!.globalAlpha = d.a * (still ? 1 : 1 - 0.6 * (0.5 + 0.5 * Math.sin(now / 650 + d.ph * 3)));
        g!.fillRect(d.x - S / 2, d.y - S / 2, S, S);
      }
      if (trip && (glow > 0 || ripple >= 0)) {
        const P = pts[trip.to], R = P.r * 2.2;
        for (const [d, dist] of near[trip.to]) {
          let b = glow * Math.exp(-(dist * dist) / (P.r * P.r));
          if (ripple >= 0) { const q = dist - ripple * R; b += 0.85 * (1 - ripple) * Math.exp(-(q * q) / 220); }
          if (b > 0.02) { g!.globalAlpha = Math.min(1, b); g!.fillRect(d.x - S / 2, d.y - S / 2, S, S); }
        }
      }
      if (trip && pulse >= 0) {
        const A = pts[trip.from], C = pts[trip.to];
        for (let k = 0; k < 16; k++) {
          const t = pulse - k * 0.012;
          if (t < 0) break;
          const q = along(A, C, t);
          g!.globalAlpha = (1 - k / 16) * 0.85; g!.beginPath(); g!.arc(q.x, q.y, Math.max(0.6, 2.6 - k * 0.13), 0, 7); g!.fill();
        }
      }
      g!.globalAlpha = 1;
      pts.forEach((p, i) => { g!.beginPath(); g!.arc(p.x, p.y, trip && i === trip.to ? 3.5 + glow * 3 : 3.5, 0, 7); g!.fill(); });
    }

    build();
    let frame = 0, fit = 0, n = 0;
    const loop = (now: number) => { render(now); frame = requestAnimationFrame(loop); };
    const fire = () => {
      if (!links.length || document.hidden) return;
      const [a, b] = links[Math.floor(hash(++n, 99) * links.length)];
      const flip = hash(n, 7) < 0.5;
      trip = { from: flip ? b : a, to: flip ? a : b, at: performance.now() };
    };
    const first = still ? 0 : window.setTimeout(fire, 900);
    const timer = still ? 0 : window.setInterval(fire, every);
    if (!still) frame = requestAnimationFrame(loop);
    const resize = () => { clearTimeout(fit); fit = window.setTimeout(build, 80); };
    window.addEventListener("resize", resize);
    const scheme = window.matchMedia?.("(prefers-color-scheme: dark)");
    scheme?.addEventListener?.("change", build);
    return () => {
      cancelAnimationFrame(frame); clearTimeout(first); clearInterval(timer); clearTimeout(fit);
      window.removeEventListener("resize", resize);
      scheme?.removeEventListener?.("change", build);
    };
  }, [every]);

  return <canvas ref={ref} className="meshfield" aria-hidden="true" />;
}
