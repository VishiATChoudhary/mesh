import { BookOpen, Eye, MessageCircleQuestion, type Icon as LucideIcon } from "./icons";

/* The three access levels, least to most. Each has its own colour (see --lvl-*) and glyph, and the badge shows how
   far up the ladder it is with three small steps, so the levels read as an order and not just three names. */
export type Level = "see" | "read" | "ask";
export const LEVELS: Record<Level, { icon: LucideIcon; name: string; says: string; rank: number }> = {
  see: { icon: Eye, name: "Listed", says: "sees it is there, nothing more", rank: 1 },
  read: { icon: BookOpen, name: "Can view", says: "their agent reads what yours has worked on", rank: 2 },
  ask: { icon: MessageCircleQuestion, name: "Can ask", says: "their agent questions a read-only copy of yours, on your usage", rank: 3 },
};

export function Badge({ level, quiet = false }: { level: Level; quiet?: boolean }) {
  const L = LEVELS[level];
  const Icon = L.icon;
  return (
    <span className="badge" data-level={level} data-quiet={quiet || undefined} title={`${L.name}: ${L.says}`}>
      <Icon size={13} strokeWidth={2.2} aria-hidden="true" />
      {L.name}
      <i className="badge-steps" aria-hidden="true">{[1, 2, 3].map((k) => <b key={k} data-on={k <= L.rank || undefined} />)}</i>
    </span>
  );
}
