# Mesh from any agent: design (short)

## Intent

Anyone on the team, in whatever agent they use (Warp, Codex app, T3, Cursor, Gemini CLI, OpenCode, Copilot CLI,
Factory, ...), can call the mesh skill and ask for their team's context. Install is one step. Asking comes first;
sharing sessions from those tools is later work.

## Goals

- One `mesh install-skill` puts the skill where every agent on the machine reads skills.
- `mesh agents / read / ask / request / inbox` work from any agent's shell, not only Claude Code and Codex.
- Late answers (after the 90 s wait) reach the agent that asked, whatever tool it runs in.

## Non-goals

- Sharing sessions from tools other than Claude Code and Codex (needs per-tool transcript readers; see `mesh-imports.md`).
- An MCP server (option B, held for tools where the skill does not take).
- Reason Machines: its agents run in their cloud and cannot reach a local `mesh`. Later.

## Anti-goals

- Writing into any tool's own config or session files beyond adding a `mesh/SKILL.md` folder.
- A late answer landing in the wrong agent's inbox.

## Approaches

- **A. Skill everywhere + CLI that works from any shell (picked).** Small change, every named agent runs shell commands,
  the skill already teaches the flow.
- B. MCP server `mesh mcp`. Works without shell, per-connection inbox for free; more to maintain and agents trigger
  on tool descriptions less reliably than on a skill. Held for later.

The user picked A ("CLI for now").

## Design

1. **Install targets.** `install-skill` writes `mesh/SKILL.md` to `~/.agents/skills` (the shared location: Warp
   recommends it, Codex, Gemini CLI, OpenCode and others read it) and, when the folder already exists, to each
   tool-specific skills folder: `~/.claude/skills`, `~/.codex/skills`, `~/.cursor/skills`, `~/.gemini/skills`,
   `~/.config/opencode/skills`, `~/.copilot/skills`, `~/.factory/skills`, `~/.warp/skills`. It never creates a
   tool's root folder. Output lists where it went. T3 and Paradev are covered through the Claude/Codex they run.
2. **Caller identity for asking.** New `caller()` next to `me()`: the Claude/Codex session when there is one;
   otherwise `{ kind: <tool>, key: "<tool>:<git root or cwd>" }`, tool detected from the environment
   (`TERM_PROGRAM=WarpTerminal`, `CURSOR_*`, `GEMINI_CLI`, `OPENCODE*`, ... else `shell`). `me()` stays strict for
   `share`/`unshare` (they need a transcript).
3. **Inbox for any caller.** `ask` and `request` always record pending under `caller().key`; the daemon files late
   answers under that key; `mesh inbox` reads by `caller().key`. Claude/Codex keep their session id as key, so
   nothing changes for them. `from` uses `<tool>-<project>` instead of `cli`.
4. **Skill text.** Say plainly that asking works from any agent, and that `mesh inbox` must be run from the same
   project folder to pick up late answers.
5. **Installer.** `site/` install.sh already runs `install-skill`; no change beyond the new targets.

## Left to the builder

Exact env var list per tool (check each on this Mac where installed), tests for `caller()` and the install targets in `test/`.
