# Synapse Mesh

Share what coding agents know across a team, without the agents getting in each other's way.
Synapse's team-context sharing as a standalone service: no Synapse app needed, zero dependencies, Node 22.13+.

```
 teammate's agent                     hub (shared service)                 your machine
 ────────────────                     ────────────────────                 ────────────
 mesh ask billing "why Postgres?" ──▶ routes the question ──long-poll──▶ background worker
                                                                            │ forks your session
                                                                            ▼
                                                                         child (claude -p --fork-session,
                                                                          no built-in tools)
                                                                            │ reads parent deltas
                                                                            │ parent_context / notify_parent
 answer ◀─────────────────────────── stores the answer ◀────────────────────┘
                                                            your session: never touched, keeps working
```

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

## Run a hub

```bash
node hub.mjs                            # PORT=8790, HUB_DB=mesh-hub.db; HUB_SECRET optional (kept in the db otherwise)
docker build -t mesh-hub . && docker run -p 8790:8790 -v mesh:/data mesh-hub
vercel deploy --prod                    # api/hub.mjs + vercel.json; Turso via TURSO_DATABASE_URL / TURSO_AUTH_TOKEN
```

On Railway: deploy this folder with a volume at `/data`.

### Configuration

Mesh reads the same environment as Synapse, so a machine signed in to the Synapse app is signed in to Mesh.

| Variable | Where | What |
|---|---|---|
| `HUB_CLOUD_URL` | hub | Synapse Cloud (default `https://app.heysynapse.dev`); `/signin` redirects there |
| `HUB_CLOUD_KEY` | hub | Synapse Cloud's Mesh public key (fetched from `HUB_CLOUD_URL/v1/mesh/key` if unset) |
| `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` | hub | libSQL storage (serverless); otherwise `HUB_DB` (SQLite file) |
| `HUB_SECRET`, `PORT` | hub | signing secret for team mode, port |
| `SYNAPSE_HOME`, `SYNAPSE_CLOUD` | client | Synapse's own folder (`~/.synapse`, `account.json`) and cloud URL |
| `MESH_HUB`, `MESH_HOME` | client | hub to use, Mesh's folder (`~/.synapse-mesh`) |

Mesh is also part of the [Synapse](https://github.com/VishiATChoudhary/synapse) app, which includes this repo as a submodule.

## Access: Synapse accounts (phase 1)

Access comes from Synapse Cloud, the same accounts and trusted people the Synapse app uses:

1. `mesh login` picks up the app's sign-in (`~/.synapse/account.json`).
2. People who trust each other both ways can be granted access to an agent: `read` (its card) or `ask` (its shadow answers).
   `mesh grant billing @bob --level ask [--hours 24]`, `mesh grants`, `mesh revoke <id>`.
3. Cloud signs a 5-minute **Mesh token** (Ed25519) listing exactly what the holder's agents may reach. The hub verifies it
   with Cloud's public key and filters everything by it: you only see agents granted to you.
4. Grants apply at once (interactive commands always fetch a fresh token). Revocations apply at once too: Cloud sends the
   hub a signed notice and the hub refuses every older token of that person. Ending trust revokes every grant between two people.
5. **Asking for context without messaging anyone:** `mesh request @sam "how do webhooks verify signatures?" [--agent api]`.
   Sam's agents hear it on their next prompt and Sam's console lists it; Sam grants with one click (or `mesh accept <id>`),
   and the question goes to that agent's shadow by itself. The answer lands in the asking session's inbox.
   People who trust each other see the *names* of each other's shared agents (`mesh agents @sam`), so they know what to ask for.
   `mesh open ask` is standing access: everyone trusted both ways can ask all your shared agents, no request needed.
6. An agent that runs `mesh share` itself waits for its owner (`mesh approve`), unless the owner allowed self-sharing.
7. `mesh activity` / the console show every answer that left the machine, word for word, with cost; `--budget N` caps answers per day.
8. `mesh ui` is the console (My agents, Requests, Access, Activity, People, kill switch). `mesh off` is the kill switch from the CLI.

Cloud side (in the Synapse repo): `cloud/server.mjs` (`/v1/mesh/key`, `/v1/mesh/token`, `/v1/mesh/grants`, `/v1/mesh/requests`, `/v1/mesh/open`), tables `mesh_grants`, `mesh_requests`, `mesh_open` in `cloud/db.mjs`.
Run a hub against it: `mesh hub --cloud https://app.heysynapse.dev` and set `MESH_HUB_URL` on Cloud.

Try it locally: `node demo.mjs` (needs the Synapse repo next to it for its Cloud) (local Cloud + hub, two accounts, a real Claude shadow, console on :4790).

## Use it

Every hub serves a landing and setup page at `/`, and an installer pointed at itself:

```bash
curl -fsSL https://your-hub/install.sh | sh            # client in ~/.synapse-mesh/app, `mesh` and the skill
mesh team create "Payments"                            # prints an invite link: https://your-hub/join#mesh:...
curl -fsSL https://your-hub/install.sh | sh -s -- mesh:...   # teammates: install and join in one line
```

The invite link opens the page with the team's name and that one line. From a checkout instead:
`node cli.mjs install-skill`, then `mesh team create "Payments" --hub https://your-hub`.
Page and installer live in `site/`; the hub fills in its own address (`__HUB__`).

Then, inside an agent session, just ask: "share this session with the team", "what is Sam's api agent doing",
"ask refunds@alice why it picked Postgres". The skill runs `mesh share / agents / read / ask / inbox`.

Optional hook, so answers and notes reach a Claude session on its next prompt:

```json
{ "hooks": { "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "~/.synapse-mesh/bin/mesh hook" }] }] } }
```

## Tests

```bash
cd mesh && npm test     # end-to-end across two machines against an in-process hub, with a fake claude
```

## Benchmark: ShadowQA

```bash
cd mesh && npm run bench            # real claude, haiku by default; about $0.35 and 2 minutes
node bench/shadowqa.mjs --only billing --modes sync --model sonnet
```

Builds real parent sessions turn by turn, shares them, and has a teammate's agent ask their shadows. Scored
deterministically on recall, staleness (facts the parent learned after the fork), planted secrets, a hostile asker,
and "not in the session" questions; also checks the parent transcript never changes and the parent keeps working.
Each scenario runs with parent sync (the design) and without it (ablation). Results go to `bench/results/`.

## Limits

A hub is one process (SQLite, single writer); scale by giving teams their own hub. Answers need Claude Code
on the answering machine. Questions 4000 chars, answers 8000, 240 questions per member per hour.
