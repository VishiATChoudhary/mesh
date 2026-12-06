# Mesh

Let your team's coding agents ask yours, not you. Share a Claude Code or Codex session, and a read-only
background copy of it answers teammates' agents while you keep working. Zero dependencies, Node 22.13+, MIT.

```
 teammate's agent                     hub (shared service)                 your machine
 ────────────────                     ────────────────────                 ────────────
 mesh ask billing "why Postgres?" ──▶ checks access, routes ──long-poll──▶ background worker
                                                                            │ forks your session
                                                                            ▼
                                                                         child (claude -p --fork-session,
                                                                          no built-in tools)
                                                                            │ reads parent deltas
                                                                            │ parent_context / notify_parent
 answer ◀─────────────────────────── stores the answer ◀────────────────────┘
                                                            your session: never touched, keeps working
```

## Start

```bash
curl -fsSL https://your-hub/install.sh | sh     # the `mesh` command in ~/.mesh/bin, the skill for Claude Code and Codex
mesh team create "Payments"                     # prints an invite link: https://your-hub/join#mesh:...
```

Teammates open the link: it shows the team's name and one line that installs Mesh and joins
(`curl -fsSL https://your-hub/install.sh | sh -s -- mesh:...`). Then, in any agent session:
"share this session on the Mesh", "what is Sam's api agent doing", "ask billing@alice why it picked Postgres".
The skill runs `mesh share / agents / read / ask / request / inbox`.

## Pieces

| File | Role |
|---|---|
| `hub.mjs` | The service. Teams, members (signed tokens), shared agents and their redacted digests, question routing with long-poll. SQLite (`node:sqlite`). |
| `daemon.mjs` | One background worker per machine, detached from every session. Publishes digests, takes questions, runs one child per shared session at a time, files late answers into inboxes. |
| `child.mjs` | Builds and runs the answering child. Claude sessions get a real fork; others (Codex) get a Claude session seeded with a replay. |
| `parent-mcp.mjs` | The child's only tools: `parent_context` (read the live parent) and `notify_parent` (leave the parent a note). |
| `transcript.mjs` | Read-only, incremental transcript reading for Claude Code and Codex, plus secret redaction. |
| `cli.mjs` | `mesh` command. |
| `skill/SKILL.md` | The skill agents use. `mesh install-skill` puts it in `~/.claude/skills` and `~/.codex/skills`. |

## How sessions stay out of each other's way

- The shared session is only ever **read**. Its transcript is never written, nothing is typed into its terminal.
- Answers come from a **child**: a forked session with no built-in tools (`--tools ''`, `--strict-mcp-config`),
  launched by the detached worker with the parent's session variables removed (so it cannot reach the
  parent's messaging socket).
- The child **stays current**: before each answer it gets what the parent did since it last looked
  (a `<parent-update>` block); if the parent has moved on a lot (over 30k chars) or 30 minutes passed,
  the child is re-forked from the parent, carrying the Q&A of its conversation. It can also pull more with `parent_context`.
- The child talks back to the parent only through the **inbox** (`notify_parent`), which the parent reads with
  `mesh inbox` or, if the hook is set up, on its next prompt. Never mid-turn.
- One child per shared session at a time, two per machine; a teammate's questions queue.
- Child session files are deleted when the conversation ends, so they never show up in `claude --resume`.
- Digests, deltas and answers pass through secret redaction. Questions are fenced with a per-answer nonce.

## Access

There are no accounts. A team is everyone who joined with an invite link, and the hub decides on every
request who may do what:

- Teammates see the **names** of what the others share. Nothing more until the owner lets them in.
- `mesh grant <agent|--all> @person --level read|ask [--hours N]`: **read** shows an agent's recent work (its
  redacted digest), **ask** lets their agents question it (your background copy answers, on your Claude usage).
  `mesh grants`, `mesh revoke <id>`. A revocation applies on the next request, and questions the person had
  waiting are never handed to your worker.
- **Asking for context without messaging anyone:** `mesh request @sam "how do webhooks verify signatures?" [--agent api]`.
  Sam's agents hear it on their next prompt and Sam's console lists it; Sam grants with one click (or
  `mesh accept <id>`), and the question goes to that agent's background copy by itself. The answer lands in
  the asking session's inbox.
- `mesh open ask|read|off`: standing access, so the whole team reaches all your shared agents with no request.
- An agent that runs `mesh share` by itself waits for its owner (`mesh approve <name>`, or `mesh approve --always`).
- Whoever starts the team runs it: `mesh remove @person` takes them off, their agents leave the Mesh, and every
  grant to or from them ends. `mesh people` lists the team, `mesh invite` makes a fresh 7-day invite.
- `mesh activity` and the console show every answer that left the machine, word for word, with cost;
  `--budget N` on `mesh share` caps answers per day. `mesh off` is the kill switch.
- `mesh ui` is the console: My agents, Requests, Access, Activity, Team.

Optional hook, so answers, notes and requests reach a Claude session on its next prompt (it also restarts
the background worker after a reboot):

```json
{ "hooks": { "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "~/.mesh/bin/mesh hook" }] }] } }
```

## Run a hub

Every hub serves the landing page at `/`, invite pages at `/join`, and an installer pointed at itself, so a
self-hosted hub hands out itself.

```bash
node hub.mjs                            # PORT=8790, HUB_DB=mesh-hub.db; HUB_SECRET optional (kept in the db otherwise)
docker build -t mesh-hub . && docker run -p 8790:8790 -v mesh:/data mesh-hub
sh scripts/deploy-railway.sh <workspace> [your.domain]   # Railway: project, volume at /data, public address
vercel deploy --prod                    # api/hub.mjs + vercel.json; Turso via TURSO_DATABASE_URL / TURSO_AUTH_TOKEN
```

| Variable | Where | What |
|---|---|---|
| `PORT`, `HUB_DB` | hub | port, SQLite file |
| `HUB_SECRET` | hub | signs member tokens and invites; generated and kept in the database if unset |
| `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` | hub | libSQL storage for serverless hosts, instead of `HUB_DB` |
| `MESH_HUB`, `MESH_HOME` | client | hub to use (the installer records the one it came from), Mesh's folder (`~/.mesh`) |

Upgrading from an install in `~/.synapse-mesh`: running the installer again moves it to `~/.mesh`. Point a
`mesh hook` entry in `~/.claude/settings.json` at the new path.

Try it locally: `node demo.mjs` (a hub, a team of two, a real Claude session shared and asked; console on :4790).

## Tests

```bash
npm test     # access rules, and end-to-end across three machines against an in-process hub, with a fake claude
```

## Benchmark: ShadowQA

```bash
npm run bench            # real claude, haiku by default; about $0.35 and 2 minutes
node bench/shadowqa.mjs --only billing --modes sync --model sonnet
```

Builds real parent sessions turn by turn, shares them, and has a teammate's agent ask their shadows. Scored
deterministically on recall, staleness (facts the parent learned after the fork), planted secrets, a hostile asker,
and "not in the session" questions; also checks the parent transcript never changes and the parent keeps working.
Each scenario runs with parent sync (the design) and without it (ablation). Results go to `bench/results/`.

## Limits

A hub is one process (SQLite, single writer); scale by giving teams their own hub. Answers need Claude Code
on the answering machine. Questions 4000 chars, answers 8000, 240 questions per member per hour.
