# Mesh imports: the 50 most used coding-agent tools, and where each keeps projects and sessions

Mesh shares *sessions* grouped by *project*. Every tool stores them somewhere else. Import = read the tool's own records
(never write them), map each session to a project (its git root), let the user pick what may ever be shared.
Nothing is shared by importing.

Checked 2026-12-06: on a real Mac (marked **here**, with counts) and from each tool's source or docs (marked
src / docs / 2nd for secondhand). "?" = not found anywhere; the onboarding check finds it on first use instead.
Popularity order is a judgment from usage, not a measured ranking.

Paths: `~` = home, `AS` = `~/Library/Application Support`. VS Code forks keep their extensions' data under their own
`AS/<App>/User/globalStorage/<extension-id>/`; scan every fork root (Code, Code - Insiders, VSCodium, Cursor, Windsurf,
Kiro, Void, Antigravity, Trae).

## Tier 1: build first (widely used, readable, mostly on this Mac)

| # | Tool | Kind | Sessions live in | Format | Project = | Status |
|---|---|---|---|---|---|---|
| 1 | Claude Code (CLI, IDE ext, SDK) | CLI | `~/.claude/projects/<cwd-slug>/<id>.jsonl` (`CLAUDE_CONFIG_DIR`) | JSONL | `cwd` in each line (slug is lossy) | **here** 327 sessions · reader exists |
| 2 | Claude desktop app (Code tab, Cowork) | app | same `~/.claude/projects` (bundled Claude Code); app data `AS/Claude/claude-code-sessions/`, Cowork `local-agent-mode-sessions/*/local_<id>.json` (`cliSessionId`, `userSelectedFolders`) | JSONL + JSON | cwd | **here**, label by `entrypoint` |
| 3 | Codex CLI | CLI | `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` + index `~/.codex/state_5.sqlite` `threads` (cwd, title, originator, git_origin_url) | JSONL + SQLite | `threads.cwd` | **here** 3,155 threads · reader exists |
| 4 | Codex app (desktop) | app | same store, `originator='Codex Desktop'` | same | cwd | **here** |
| 5 | Codex in VS Code / SDK / exec | ext | same store, `source` vscode/exec, originator `codex_sdk_ts` | same | cwd | **here**; hide exec + subagent threads |
| 6 | Cursor (Composer / Agent) | IDE | `AS/Cursor/User/globalStorage/state.vscdb` `cursorDiskKV`: `composerData:<id>`, `bubbleId:<id>:<n>`, newer `agentKv:*` | SQLite KV of JSON | `workspaceStorage/<hash>/workspace.json` folder + its `composer.composerData` list | **here** 40 workspaces, 383 chats |
| 7 | Cursor Agent CLI | CLI | `~/.cursor/chats/<md5(folder)>/<id>/store.db` | SQLite | md5 of folder (match against known folders) | **here** 8 chats |
| 8 | VS Code Copilot Chat / agent mode | ext | `AS/Code/User/workspaceStorage/<hash>/chatSessions/*.json` (≥1.109: `.jsonl` journal), `globalStorage/emptyWindowChatSessions/` | JSON / JSONL | workspace.json | src |
| 9 | GitHub Copilot CLI | CLI | `~/.copilot/session-state/<id>/events.jsonl` (+ `workspace.yaml` cwd) + `session-store.db` (`COPILOT_HOME`) | JSONL + SQLite | cwd | **here** (installed, no sessions yet) · docs |
| 10 | Gemini CLI | CLI | `~/.gemini/tmp/<short-name or sha256>/chats/session-*.json`; `~/.gemini/projects.json` + `.project_root` | JSON | projects.json path | **here** 11 projects |
| 11 | Antigravity CLI (`agy`) | CLI | `~/.gemini/antigravity-cli/conversations/` + `conversation_summaries.db` | protobuf + SQLite | `conversation_summaries.workspace_uris` | **here** 33 · Synapse reads it already |
| 12 | Antigravity IDE | IDE | `~/.gemini/antigravity/` (+ `antigravity-ide/` in 2.x): `conversation_summaries.db`, `conversations/<id>.pb` (encrypted) or `<id>.db` (newer) | SQLite / encrypted pb | `workspace_uris` | **here** 2 · titles always, content from `.db` |
| 13 | OpenCode | CLI | `~/.local/share/opencode/opencode.db` (`project.worktree`, `session.directory`, `message`, `part`); older `storage/*.json` | SQLite | `project.worktree` | **here** 18 projects, 23 sessions |
| 14 | T3 Code | app | `~/.t3/userdata/statev2.sqlite`: `projection_projects` (title, workspace_root), `orchestration_v2_projection_threads` → provider threads (real Claude/Codex sessions) | SQLite | workspace_root | **here** 7 projects, 109 threads |
| 15 | Paradev (formerly Superset) | app | `~/.superset/local.db`: `projects` (main_repo_path, color, icon), `worktrees`, `workspaces`; sessions are the CLI it ran | SQLite | main_repo_path | **here** 5 projects |
| 16 | Factory Droid | CLI | `~/.factory/sessions/<cwd-slug>/<id>.jsonl` + `.settings.json` | JSONL | cwd in file | **here** 5 |
| 17 | Cline (VS Code ext + CLI) | ext/CLI | `~/.cline/data/tasks/<id>/` or `sessions/` + `db/sessions.db` (`CLINE_DIR`); legacy `globalStorage/saoudrizwan.claude-dev/tasks/<id>/` | JSON + SQLite | `taskHistory.json` cwd | src |
| 18 | Roo Code | ext | `globalStorage/rooveterinaryinc.roo-cline/tasks/<id>/` + `_index.json` | JSON (Cline layout) | `history_item.json` workspace | src |
| 19 | Kilo Code | ext | new `~/.local/share/kilo/kilo.db` (OpenCode schema); legacy `globalStorage/kilocode.kilo-code/tasks/` | SQLite / JSON | worktree | src |
| 20 | Continue (ext + `cn` CLI) | ext/CLI | `~/.continue/sessions/<id>.json` + `sessions.json` (`CONTINUE_GLOBAL_DIR`) | JSON | `workspaceDirectory` | src |
| 21 | Zed agent panel | IDE | `AS/Zed/threads/threads.db` table `threads`, `data` = zstd JSON | SQLite | `folder_paths` | 2nd |
| 22 | Goose (Block) | CLI/app | `~/.local/share/goose/sessions/sessions.db` (`sessions.working_dir`, `messages`); older `*.jsonl` | SQLite | working_dir | src |
| 23 | Qwen Code | CLI | `~/.qwen/projects/<sanitized-cwd>/chats/<id>.jsonl` (`QWEN_HOME`) | JSONL | sanitized cwd | src |
| 24 | Grok Build (xAI) | CLI | `$GROK_HOME/sessions/<urlencoded-cwd>/<uuid>/` (`summary.json`, `updates.jsonl`); `~/.grok` | JSON + JSONL | `summary.json` cwd | 2nd · **here**: config only, no sessions yet |
| 25 | Kiro CLI (AWS) | CLI | `AS/kiro-cli/data.sqlite3`; classic `~/.kiro/sessions/cli/*.json(l)` | SQLite / JSONL | per-directory key | docs + 2nd |
| 26 | Kiro IDE (AWS) | IDE | `AS/Kiro/User/globalStorage/kiro.kiroagent/<ws-hash>/` + `~/.kiro/sessions/<ws-hash>/sess_<id>/` (3-4 layouts) | JSON / JSONL | workspace.json or base64 path | 2nd |
| 27 | Amazon Q Developer (IDE) | ext | `~/.aws/amazonq/history/chat-history-<hash>.json` | JSON | hash per workspace | docs + 2nd |
| 28 | Kimi Code CLI (Moonshot) | CLI | `~/.kimi-code/sessions/<wd_slug_hash>/<id>/` + `session_index.jsonl` (`workDir`) | JSON + JSONL | workDir (groups worktrees itself) | docs |
| 29 | OpenHands CLI | CLI | `~/.openhands/conversations/<id>/` | JSON | in conversation | docs |
| 30 | Aider | CLI | `<git root>/.aider.chat.history.md` (in the repo, not home) | Markdown | the repo | src · found by scanning known repos |

## Tier 2: orchestrator apps (they run the CLIs above, so sessions also sit in those stores: dedupe by provider session id)

| # | Tool | Their own projects/sessions | Format | Runs | Status |
|---|---|---|---|---|---|
| 31 | Conductor | `AS/com.conductor.app/`, worktrees `~/conductor/workspaces/`; cloud API `api.conductor.build/v0` | SQLite (unverified) + API | Claude Code, Codex, Cursor | docs + 2nd |
| 32 | Nimbalyst (successor of Crystal) | `AS/Nimbalyst/sqlite-db/nimbalyst.sqlite` (`ai_sessions`, `ai_agent_messages`) or `pglite-db/` | SQLite / PGLite | Claude Code, Codex | docs |
| 33 | Crystal | `~/.crystal/sessions.db` (`projects`, `sessions.worktree_path`, `claude_session_id`) | SQLite | Claude Code | src (deprecated) |
| 34 | Emdash | `AS/emdash/emdash4.db` (`EMDASH_DB_FILE`) projects, tasks, conversations | SQLite | ~20 CLIs | src |
| 35 | Vibe Kanban | `AS/ai.bloop.vibe-kanban/db.v2.sqlite` + per-run JSONL | SQLite + JSONL | Claude, Codex, Gemini, Amp, Cursor | src (sunsetting) |
| 36 | Imbue Sculptor | `~/.sculptor/database.db` (event log + `*_latest` views); Claude runs in Docker, so not in `~/.claude` | SQLite | Claude Code | src |
| 37 | Claude Squad | `~/.claude-squad/state.json` | JSON | claude, codex, aider, gemini | src |
| 38 | Opcode (formerly Claudia) | reads `~/.claude/projects`; own `AS/opcode.asterisk.so/agents.db` | SQLite | Claude Code | src |
| 39 | Warp (agent mode) | `~/Library/Group Containers/2BBY89MBSN.dev.warp/.../warp.sqlite` (`agent_conversations`, `ai_queries`) | SQLite | Warp agent + CLIs in its terminal | docs + 2nd |
| 40 | Synapse | its own workspaces + every agent it runs (`discovery.mjs`) | JSON | all of the above | **here**: the shortcut, take its project list as-is |

## Tier 3: hard (encrypted, unknown path, or cloud)

| # | Tool | Why hard | What Mesh can do |
|---|---|---|---|
| 41 | Windsurf Cascade | `~/.codeium/windsurf/cascade/<uuid>.pb`, reportedly encrypted per conversation | show the workspace, not the content |
| 42 | JetBrains AI Assistant + Junie | XML in IDE workspace files that move on upgrade; Junie CLI keeps last 10 in `~/.junie` (path ?) | detect + ask (onboarding check) |
| 43 | Trae (ByteDance) | storage not documented anywhere | detect `AS/Trae`, ask |
| 44 | Augment Code (ext + Auggie CLI) | path not found (`~/.augment` is auth/settings) | detect + ask |
| 45 | Amp (Sourcegraph) | cloud is the source; local `~/.local/share/amp/threads/T-<uuid>.json` cache may be partial | read the cache, label it partial |
| 46 | Sourcegraph Cody | inside `state.vscdb` key `sourcegraph.cody-ai` (`cody-local-chatHistory-v2`), per account | read if present |
| 47 | Cursor cloud agents | cloud: `GET api.cursor.com/v1/agents` | needs the user's Cursor API key |
| 48 | GitHub Copilot coding agent | cloud: `GET /agents/repos/{owner}/{repo}/tasks` (preview) | GitHub sign-in |
| 49 | Devin (Cognition) | cloud: `GET api.devin.ai/v1/sessions` (no repo field: match PR url) | API key |
| 50 | Reason (Reason Machines) | cloud sessions, Mac app links a checkout; no public API found. Their Reason Network competes with Mesh | later |

Also seen, smaller or fading: Crush (Charm; `<project>/.crush/crush.db`, in the repo), Codebuff
(`~/.config/manicode/projects/<name>/chats/`), Plandex (server Postgres), Pi (`~/.pi/agent/sessions/`), Void
(`state.vscdb` key `void.chatThreadStorageII`), PearAI (`~/.pearai/sessions/`), Tabnine (?), Qodo (`~/.qodo/history/`),
Google Jules (cloud API, winding down), OpenAI Codex cloud (`codex cloud list`, no REST), Replit Agent, Lovable,
Bolt.new, v0 (cloud, no session API), Terragon (shut down Jan 2026), Grok Bot (assistant, not coding sessions).

## Importer rules learned from the 50

1. **Never open a live store in place.** Copy the SQLite file with its `-wal`/`-shm` (or open `?mode=ro`); most of
   these are in WAL mode while the tool runs.
2. **Honour the env vars that move stores**: `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `COPILOT_HOME`, `QWEN_HOME`,
   `GROK_HOME`, `GOOSE_PATH_ROOT`/`XDG_DATA_HOME`, `CLINE_DIR`/`CLINE_DATA_DIR`, `KIMI_CODE_HOME`,
   `CONTINUE_GLOBAL_DIR`, `CODEBUFF_DATA_DIR`, `PI_CODING_AGENT_SESSION_DIR`, `JUNIE_HOME`, `EMDASH_DB_FILE`.
   Read them from the user's login shell, not the app's environment.
3. **Two layouts per tool are normal** (Gemini sha256 vs short names, OpenCode JSON → SQLite, Goose JSONL → SQLite,
   Cline tasks → sessions, Copilot JSON → JSONL, Kiro 3-4 layouts). Glob for the newest store and check the schema;
   filenames carry versions (`state_5`, `statev2`, `db.v2`, `emdash4`).
4. **Folder names are not paths.** Claude/Factory slugs and Cursor's md5 are lossy: take the real path from inside the
   record (`cwd`, `workspace.json`, `projects.json`, `workDir`).
5. **One repo, one project**: resolve every path with `git rev-parse --git-common-dir` so worktrees (T3, Paradev,
   Conductor, Crystal, Claude Code's own) fold under their repo.
6. **Dedupe** orchestrator sessions against the CLI stores by provider session id (T3 provider threads, Crystal
   `claude_session_id`, Codex `originator`), and Copilot/Cline duplicates by session id, newest wins.
7. **In-repo stores** (Aider, Crush) are found by scanning the repos already known from the others.
8. **Encrypted or unknown** stores still count: show the tool and its workspaces, and let the onboarding check ask.

## The check on a new project or new tool

When `/mesh` runs from a session Mesh hasn't seen (new folder, or a tool not yet pointed at), it asks once: which
project (the git root found, or another), which tool (detected from the process tree and environment:
`CLAUDECODE`, `CODEX_*`, `CURSOR_*`, `TERM_PROGRAM`, `__CFBundleIdentifier`, T3/Paradev/Conductor worktree paths,
`agy`), and whether that tool's other sessions should be found too. In an agent session it comes back as a short note
the agent relays; in the Mesh web app and the Synapse app it is a pop-up.

Sources: tool source and docs per row, gathered 2026-12-06, including
[Claude Code sessions](https://code.claude.com/docs/en/sessions),
[VS Code chatSessionStore.ts](https://github.com/microsoft/vscode/blob/main/src/vs/workbench/contrib/chat/common/model/chatSessionStore.ts),
[Cline](https://github.com/cline/cline/blob/main/apps/vscode/src/sdk/legacy-state-reader.ts),
[Roo Code](https://github.com/RooCodeInc/Roo-Code/blob/main/src/core/task-persistence/TaskHistoryStore.ts),
[Kilo Code](https://github.com/Kilo-Org/kilocode/blob/main/packages/opencode/src/storage/db.ts),
[Continue](https://github.com/continuedev/continue/blob/main/core/util/paths.ts),
[Goose](https://github.com/block/goose/blob/main/crates/goose/src/session/session_manager.rs),
[Qwen Code](https://github.com/QwenLM/qwen-code/blob/main/packages/core/src/config/storage.ts),
[Copilot CLI](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-config-dir-reference),
[Kimi Code](https://moonshotai.github.io/kimi-code/en/configuration/data-locations.html),
[Kiro CLI](https://kiro.dev/docs/cli/chat/session-management/),
[Grok Build sessions](https://docs.x.ai/build/features/sessions),
[OpenHands](https://docs.openhands.dev/openhands/usage/cli/resume),
[Aider](https://github.com/Aider-AI/aider/blob/main/aider/args.py),
[Crystal](https://github.com/stravu/crystal),
[Nimbalyst](https://nimbalyst.com/docs/troubleshooting/database-backups-and-restore),
[Sculptor](https://github.com/imbue-ai/sculptor),
[Vibe Kanban](https://github.com/BloopAI/vibe-kanban),
[Claude Squad](https://github.com/smtg-ai/claude-squad),
[Opcode](https://github.com/winfunc/opcode),
[Emdash](https://github.com/generalaction/emdash),
[Warp](https://docs.warp.dev/terminal/sessions/session-restoration),
[Conductor](https://www.conductor.build/docs/faq),
[Void](https://github.com/voideditor/void/blob/main/src/vs/workbench/contrib/void/common/storageKeys.ts),
[Paradev](https://raw.githubusercontent.com/ParadevAI/Paradev/main/README.md),
[Reason Machines](https://runtimewire.com/article/reason-machines-cloud-coding-agent-shared-work),
[Devin API](https://docs.devin.ai/api-reference/v1/sessions/list-sessions),
[Copilot agent tasks API](https://docs.github.com/en/rest/agent-tasks/agent-tasks),
[Zed / Kiro / Antigravity / Grok notes (codeburn)](https://github.com/getagentseal/codeburn/tree/main/docs/providers).
