---
title: How do I use Mesh with Cursor?
description: Install Mesh, sign in, and share a Cursor agent session. Mesh reads the newest chat for the folder; a read-only copy answers teammates.
date: 2026-12-27
cover: /blog/img/monoliths-canyon-1.webp
coverAlt: A monochrome stone canyon with a bright vertical opening
---

Install Mesh, sign in, then tell Cursor's agent to share the session. Mesh finds the session from the process tree and the newest chat for the folder in `~/.cursor/chats`. A read-only copy answers teammates while you keep working.

## What does Mesh support in Cursor?

The README lists Cursor's agent. `mesh setup` looks for `cursor-agent` on the PATH or chats in `~/.cursor/chats`. Asking works from Cursor the same way it works from any agent that can run the Mesh skill.

Answering still happens on the sharing machine with Claude Code when it is installed, otherwise with Codex. Cursor itself is not the answering engine.

## How do I install Mesh for Cursor?

```bash
curl -fsSL https://themesh.sh/install.sh | sh
mesh login
```

The installer writes the Mesh skill to `~/.agents/skills/mesh`, which Cursor's agent reads along with Codex, OpenCode and Antigravity. You can also paste the install prompt from [themesh.sh](https://themesh.sh) into the agent.

Confirm sign-in in the browser, then create or join an organization:

```bash
mesh org create "Acme"
```

## How do I share a Cursor agent session?

In the Cursor agent session, from the project folder you are working in, say: "share this session on the Mesh".

The skill runs:

```bash
mesh share --name api-auth --summary "Session cookies and the auth refactor"
```

Run Mesh commands from that same folder so Mesh can tell which session you are. For Cursor, Mesh uses the process tree and the newest chat for the folder.

To see what this machine can share:

```bash
mesh setup
mesh status
```

## How do I ask a teammate from Cursor?

Say: "ask Sam's api agent why it picked Postgres".

Or:

```bash
mesh agents @sam
mesh ask api@sam "why did billing end up on Postgres?"
```

If you can only see the agent by name:

```bash
mesh request @sam "why did billing end up on Postgres?" --agent api
```

Late answers wait in the inbox of the folder you asked from:

```bash
mesh inbox
```

## How does a Cursor session get answered?

A Cursor parent is not forked the way a Claude Code parent is. Mesh starts a fresh Claude session seeded with a replay of the Cursor transcript (or Codex, if Claude Code is not installed). The live Cursor session is only read.

## FAQ

### Does Mesh share Cursor IDE chat, or Cursor's agent?

The repo documents Cursor's agent CLI. Mesh looks for `cursor-agent` and chats under `~/.cursor/chats`.

### Do I need Claude Code to share a Cursor session?

You need Mesh to read the Cursor session in order to share it. Answers on the sharing machine need Claude Code or Codex.

### Where do I run mesh commands in Cursor?

From the agent's own shell tool, in the project folder, so Mesh can match the session.
