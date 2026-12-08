import { useEffect, useRef, useState } from "react";

/* Small pieces of the landing page. Nothing here imports from ui/ (see landing.tsx). */

export type Agent = "claude" | "codex" | "cursor" | "antigravity" | "opencode" | "copilot";
const MONO: Agent[] = ["codex", "cursor", "opencode", "copilot"];

/* an agent's logo on a small tile; the one-colour logos turn white on the dark page */
export function Logo({ name, size }: { name: Agent; size?: "sm" | "lg" }) {
  return (
    <span className="lg" data-size={size}>
      <img src={`/logos/${name}.svg`} alt="" width="16" height="16" data-mono={MONO.includes(name) || undefined} />
    </span>
  );
}

export function MeshMark({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth="2">
        <circle cx="5" cy="6" r="2.4" /><circle cx="19" cy="6" r="2.4" /><circle cx="12" cy="18" r="2.4" />
        <path d="M7.2 7.1l3.6 8.7M16.8 7.1l-3.6 8.7M7.4 6h9.2" />
      </g>
    </svg>
  );
}

/* a shell command with a copy button; without clipboard access it selects the text instead */
export function Cmd({ text, label }: { text: string; label?: string }) {
  const [state, setState] = useState<"" | "done" | "select">("");
  const code = useRef<HTMLElement | null>(null);
  const t = useRef(0);
  useEffect(() => () => window.clearTimeout(t.current), []);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setState("done"); }
    catch { if (code.current) getSelection()?.selectAllChildren(code.current); setState("select"); }
    window.clearTimeout(t.current);
    t.current = window.setTimeout(() => setState(""), 1600);
  };
  return (
    <div className="cmd">
      <code ref={code}>{text}</code>
      <button type="button" className="cmd-copy" data-state={state || undefined} onClick={copy} aria-label={label ? `Copy ${label}` : "Copy command"}>
        {state === "done" ? "Copied" : state === "select" ? "Selected" : "Copy"}
      </button>
      <span className="sr-only" aria-live="polite">{state === "done" ? "Copied" : state === "select" ? "Selected, press Command C or Control C to copy" : ""}</span>
    </div>
  );
}

/* in view once: for the parts that move only when you can see them */
export function useInView<T extends Element>(threshold = 0.35) {
  const ref = useRef<T | null>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setInView(e.isIntersecting), { threshold });
    io.observe(el);
    return () => io.disconnect();
  }, [threshold]);
  return [ref, inView] as const;
}

export const reduced = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
