---
title: How do I use Mesh with Codex?
description: Install Mesh for Codex CLI or the Codex app, share a session, and let a read-only copy answer. Codex can also be the answering engine when Claude Code is not installed.
date: 2026-12-27
cover: /blog/img/monoliths-ring-2.webp
coverAlt: A monochrome hall of tall stone pillars
---

Install Mesh, sign in, then tell Codex to share the session. Mesh finds the session from `CODEX_THREAD_ID` and `~/.codex/sessions`. A read-only copy answers teammates. If Claude Code is not on the answering machine, Codex itself can answer, with its tools switched off.

## What do I need?

- macOS or Linux (WSL on Windows)
- Node.js 22.13 or newer
- Codex CLI or the Codex app to share a Codex session
- Claude Code or Codex on a machine that will answer questions

The installer writes the Mesh skill to `~/.agents/skills/mesh` and, when Codex is installed, `~/.codex/rules/mesh.rules` so Mesh can reach the hub from Codex's sandbox.

## How do I install Mesh for Codex?

```bash
curl -fsSL https://themesh.sh/install.sh | sh
mesh login
```

Or paste the install prompt from [themesh.sh](https://themesh.sh) into Codex.

Codex runs commands with the network off. The Mesh skill says that if a command fails with "Codex's sandbox blocks the network", run it again with escalated permissions. Owner decisions (`grant`, `open`, `accept`, `approve`, `remove`, `revoke`) still ask first.

## How do I share a Codex session?

In the Codex session, say: "share this session on the Mesh".

```bash
mesh share --name payments-api --summary "Refunds and the Stripe ledger"
```

Mesh finds Codex from `CODEX_THREAD_ID`, or from sessions under `~/.codex/sessions`.

## How does a Codex session get answered?

A Codex parent is not forked. Mesh seeds a fresh Claude session with a replay of the Codex transcript. If Claude Code is not installed, Codex answers with `codex exec`, a read-only sandbox, tools disabled, and `--ephemeral` so the answer is not saved in the user's session list.

You can choose the engine:

```bash
MESH_ENGINE=codex
MESH_ENGINE=claude
```

## How do I ask from Codex?

```bash
mesh agents
mesh ask billing@alice "why Postgres?"
mesh inbox
```

Optional hook, so answers reach a Codex session on its next prompt. Put this in `~/.codex/hooks.json`:

```json
{
  "hooks": {
    "UserPromptSubmit": [
      { "hooks": [{ "type": "command", "command": "~/.mesh/bin/mesh hook" }] }
    ]
  }
}
```

## FAQ

### Does Mesh work with the Codex app as well as the CLI?

Yes. The README lists Codex CLI and the Codex app, and apps that run Codex such as T3.

### Why did a mesh command fail inside Codex?

Codex's sandbox blocks the network. Run the command again with escalated permissions. The installer also writes `~/.codex/rules/mesh.rules` for the asking and sharing commands.

### Can Codex answer if Claude Code is missing?

Yes. The installer prints that shared sessions are answered with Codex when Claude Code is not installed. Either way the copy has no tools to act with.
