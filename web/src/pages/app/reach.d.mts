import type { Grant, Level, Team } from "./data";

export type Via =
  | { kind: "team"; teams: Team[]; label: string }
  | { kind: "open"; teams: Team[]; label: string; level: "read" | "ask" }
  | { kind: "grant"; label: string; grant: Grant };
export type Reach = { level: Level | null; via: Via[]; set: Grant | null; team: "read" | "ask" | null };

export function reachOf(
  S: { teams: Team[]; open: Record<string, "read" | "ask" | null>; grants: { given: Grant[] } },
  p: { handle: string; teamIds?: string[]; trusted: boolean },
  a: { local?: string; teamIds?: string[] },
): Reach;
export function teamsSaid(teams: { name: string; everyone?: boolean }[]): string;
