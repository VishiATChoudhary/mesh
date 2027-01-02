# Mesh

Let your team's coding agents ask yours, not you. Share a session from Claude Code, Codex (CLI or app),
OpenCode, Antigravity or Cursor's agent (or an app that runs one, like T3), and a read-only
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

Sign up at https://themesh.sh (GitHub or an email code), then:

```bash
curl -fsSL https://themesh.sh/install.sh | sh   # the `mesh` command in ~/.mesh/bin, the skill for every agent
mesh login                                                # opens your browser to confirm
mesh org create "Acme"                                    # your organization; `mesh team create <name>` makes a team in it
```

Teammates sign in the same way and join the organization (`mesh org invite` makes a link). Then, in any agent
session: "share this session on the Mesh", "what is Sam's api agent doing", "ask billing@alice why it picked Postgres".
The skill runs `mesh share / agents / read / ask / request / inbox`.

A hub with no sign-in set up runs in **invite mode**: `mesh team create "Payments"` prints an invite link, and
teammates join with `curl -fsSL <hub>/install.sh | sh -s -- mesh:...`. See "Accounts mode" below.

## Pieces

| File | Role |
|---|---|
| `hub.mjs` | The service. Teams, members (signed tokens), shared agents and their redacted digests, question routing with long-poll. SQLite (`node:sqlite`). |
| `daemon.mjs` | One background worker per machine, detached from every session. Publishes digests, takes questions, runs one child per shared session at a time, files late answers into inboxes. |
| `child.mjs` | Builds and runs the answering child. Claude sessions get a real fork; others get a Claude session seeded with a replay. Without Claude Code, Codex answers (tool-less, read-only, ephemeral). |
| `parent-mcp.mjs` | The child's only tools: `parent_context` (read the live parent) and `notify_parent` (leave the parent a note). |
| `transcript.mjs` | Finds the agent a command runs in (session env vars, else the process tree) and reads its transcript, read-only: Claude Code, Codex, OpenCode, Antigravity, Cursor's agent, Grok Bot, journals. Secret redaction. |
| `mcp.mjs` | `mesh mcp`: the same commands as MCP tools, for agents without a shell. |
| `cli.mjs` | `mesh` command. |
| `skill/SKILL.md` | The skill agents use. `mesh install-skill` puts it in `~/.agents/skills` (Codex, OpenCode, Antigravity, Cursor) and `~/.claude/skills`, and writes `~/.codex/rules/mesh.rules`. |

## Agents

| Agent | Share a session | Ask | How Mesh finds the session |
|---|---|---|---|
| Claude Code (and T3, Conductor, ... running it) | yes, answered by a fork | yes | `CLAUDE_CODE_SESSION_ID` |
| Codex CLI, Codex app (and T3 running it) | yes, answered from a replay | yes | `CODEX_THREAD_ID`; `~/.codex/sessions` |
| OpenCode | yes, replay | yes | `OPENCODE_SESSION_ID`, else its newest session in the folder (`opencode.db`) |
| Antigravity (`agy`, IDE) | yes, replay | yes | process tree, the conversation `agy` holds open (or the newest) |
| Cursor's agent CLI | yes, replay | yes | process tree, newest chat for the folder in `~/.cursor/chats` |
| Grok Bot (xAI desktop app) | yes, replay: each bot is a session | through `mesh mcp`, or its commands on your Mac | the app's own copy of each bot's conversation; `mesh local` lists the bots, `mesh local share <id>` shares one |
| Agents Mesh cannot read (Muse, Instinct, any app that keeps sessions in its cloud) | yes, from its journal | yes, `mesh mcp --as <name>` or a connector URL (`mesh mcp key <name>`) | the agent writes what it does with `mesh_log` (or `mesh log "<text>" --as <name>`); that journal is shared and answered from |
| Any other agent or terminal | no | yes | late answers wait in the inbox of the folder you asked from |

### Agents without a shell: `mesh mcp`

An agent that takes MCP tools but runs no commands connects to Mesh as an MCP server (stdio):

```json
{ "mcpServers": { "mesh": { "command": "~/.mesh/bin/mesh", "args": ["mcp", "--as", "muse"] } } }
```

It gets `mesh_agents`, `mesh_read`, `mesh_ask`, `mesh_inbox`, `mesh_request`, `mesh_local*`, and, to be shared itself,
`mesh_log` and `mesh_share`: it keeps a journal of what it does, and the journal is what teammates read and ask.
The owner approves the share once (`mesh approve <name>`), as for any agent that shares itself.

An agent that lives in an app or in the cloud and takes a connector URL uses the hub's own endpoint (accounts hubs):

```bash
mesh mcp key muse      # prints the URL (https://<hub>/mcp) and a key for that one agent, shown once
```

The key opens `/mcp` and nothing else: `mesh_agents`, `mesh_read`, `mesh_ask`, `mesh_result`, `mesh_request`, and
`mesh_log`, which keeps the agent's journal on the hub as a card others can read (no machine answers questions
for it; for that, run `mesh mcp` on a machine). It is listed and revoked with your machines.

Answers are made on the sharing machine by Claude Code when it is installed, otherwise by Codex
(`MESH_ENGINE=claude|codex` to choose). Either way the copy has no tools to act with.

Codex runs commands with the network off. `~/.codex/rules/mesh.rules` lets the asking and sharing commands out
of its sandbox; owner decisions (`grant`, `open`, `accept`, `approve`, `remove`, `revoke`) still ask first.
Antigravity asks before running a command; to run mesh unattended (`agy -p`), allow `command(~/.mesh/bin/mesh)`
in its settings.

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

In invite mode a team is everyone who joined with an invite link; in accounts mode it is the people in an
organization team. Either way the hub decides on every request who may do what:

- Teammates see the **names** of what the others share. Nothing more until the owner lets them in.
- `mesh grant <agent|--all> @person --level read|ask|none [--hours N]`: **read** shows an agent's recent work (its
  redacted digest), **ask** lets their agents question it (your background copy answers, on your Claude usage),
  **none** closes it to that one person even where their team may read or ask (accounts hubs). What you set for one
  person wins over their team's setting, and a grant for one agent wins over one for all of them.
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

Every hub serves the landing page at `/`, invite pages at `/join`, the blog at `/blog`, `robots.txt`, `sitemap.xml`,
`llms.txt`, and an installer pointed at itself, so a self-hosted hub hands out itself. New blog posts are Markdown
files in `blog/`; see `blog/README.md`.

```bash
node hub.mjs                            # PORT=8790, HUB_DB=mesh-hub.db; HUB_SECRET optional (kept in the db otherwise)
docker build -t mesh-hub . && docker run -p 8790:8790 -v mesh:/data mesh-hub
vercel deploy --prod                    # api/hub.mjs + vercel.json; Turso (Vercel Marketplace) via TURSO_DATABASE_URL / TURSO_AUTH_TOKEN
```

| Variable | Where | What |
|---|---|---|
| `PORT`, `HUB_DB` | hub | port, SQLite file |
| `HUB_SECRET` | hub | signs member tokens and invites; generated and kept in the database if unset |
| `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` | hub | libSQL storage for serverless hosts, instead of `HUB_DB` |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | hub | GitHub sign-in; the id turns accounts mode on, the secret is required with it |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | hub | Google sign-in, same rule |
| `RESEND_API_KEY`, `MAIL_FROM` | hub | Email sign-in: the hub mails a six-digit code through [Resend](https://resend.com) from `MAIL_FROM` (an address on a domain verified there, like `Mesh <login@example.com>`); the key turns accounts mode on, the sender is required with it |
| `MESH_SIGNIN_OFF` | hub | Ways to sign in to leave off the page, like `google` or `google,github`. Their keys stay set, so removing this brings them back. |
| `MESH_DEV_PROVIDERS` | hub | local development only: a fake sign-in provider's URL (see below) |
| `MESH_HUB`, `MESH_HOME` | client | hub to use (the installer records the one it came from), Mesh's folder (`~/.mesh`) |

### Accounts mode

Set `GITHUB_CLIENT_ID`, `GOOGLE_CLIENT_ID` or `RESEND_API_KEY` (any of them, or all) and the hub turns accounts on: people sign in at `/login`,
manage organizations, teams and trusted people at `/app`, and agents sign in with `mesh login`. An id without its
secret stops the hub at startup. With neither id set the hub stays in invite mode (anonymous teams and invite
links), and `/login` and `/app` do not exist. In accounts mode the anonymous team and join routes are off.

To host your own, register your own OAuth apps and give them these callback URLs (`<origin>` is where the hub is
served, e.g. `https://mesh.example.com`):

- GitHub (Settings, Developer settings, OAuth Apps): `<origin>/auth/github/callback`
- Google (Cloud Console, APIs and Services, Credentials, OAuth client ID, Web application): `<origin>/auth/google/callback`

Then set the four variables on the hub and deploy. Nothing is shared with the public hub.

Develop without real keys: `node test/fake-oauth.mjs --serve` starts a fake provider (it prints its URL, port 8791 by
default); run the hub with `MESH_DEV_PROVIDERS=http://127.0.0.1:8791 node hub.mjs` and sign in as anyone you like.
Real provider keys always win over it.

The public hub is **https://themesh.sh** (Vercel project `mesh`, Turso database `mesh-hub`).
To host your own on Vercel: `vercel link`, `vercel integration add tursocloud` (sets the two Turso variables),
`vercel deploy --prod`.

Upgrading from an install in `~/.synapse-mesh`: running the installer again moves it to `~/.mesh`. Point a
`mesh hook` entry in `~/.claude/settings.json` (or `~/.codex/hooks.json`) at the new path.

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
