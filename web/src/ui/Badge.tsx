import { BookOpen, Eye, MessageCircleQuestion, type LucideIcon } from "lucide-react";

/* The three access levels, least to most. Each has its own colour (see --lvl-*) and glyph, and the badge shows how
   far up the ladder it is with three small steps, so the levels read as an order and not just three names. */
export type Level = "see" | "read" | "ask";
export const LEVELS: Record<Level, { icon: LucideIcon; name: string; says: string; rank: number }> = {
  see: { icon: Eye, name: "See", says: "can see the agent is there", rank: 1 },
  read: { icon: BookOpen, name: "Read", says: "can read what the session knows", rank: 2 },
  ask: { icon: MessageCircleQuestion, name: "Ask", says: "can ask the session questions", rank: 3 },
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
