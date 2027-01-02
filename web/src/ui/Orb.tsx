import type { CSSProperties, ReactNode } from "react";

/* A person or an agent, drawn as an orb. With a picture it is the picture, round; without one it is a soft lit sphere
   whose hue comes from the name, so the same person is the same colour on every page. `ring` marks you. */
export function hueOf(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) % 360;
}

// a flat monogram: the first letter or digit of the handle, nothing when there is none
const initial = (seed: string) => (seed.match(/[a-z0-9]/i)?.[0] || "").toUpperCase();

export function Orb({ seed = "", src, size = 32, ring = false, label, children, className }: {
  seed?: string; src?: string | null; size?: number; ring?: boolean; label?: string; children?: ReactNode; className?: string;
}) {
  const style = { width: size, height: size, ["--orb-s" as string]: size } as CSSProperties;
  return (
    <span className={["orb", className || ""].join(" ")} data-ring={ring || undefined} style={style} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      {src ? <img src={src} alt="" referrerPolicy="no-referrer" draggable={false} /> : null}
      {children ?? (src ? null : initial(seed))}
    </span>
  );
}
