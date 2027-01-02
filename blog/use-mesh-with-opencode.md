---
title: How do I use Mesh with OpenCode?
description: Install Mesh, sign in, and share an OpenCode session. Mesh finds the session from OPENCODE_SESSION_ID or the newest session in the folder.
date: 2026-12-27
cover: /blog/img/monoliths-canyon-2.webp
coverAlt: A monochrome canyon of stone with a shaft of light
---

Install Mesh, sign in, then tell OpenCode to share the session. Mesh finds the session from `OPENCODE_SESSION_ID`, or from the newest session in the folder in `opencode.db`. A read-only copy answers teammates while you keep working.

## How do I install Mesh for OpenCode?

```bash
curl -fsSL https://themesh.sh/install.sh | sh
mesh login
```

The installer writes the Mesh skill to `~/.agents/skills/mesh`, which OpenCode reads. You can also paste the install prompt from [themesh.sh](https://themesh.sh) into OpenCode.

Then:

```bash
mesh org create "Acme"
mesh setup
```

`mesh setup` lists every agent on this machine and what each still needs. OpenCode shows as ready when `opencode` is on the PATH.

## How do I share an OpenCode session?

In the OpenCode session, from the project folder, say: "share this session on the Mesh".

```bash
mesh share --name invoice-export --summary "PDF invoices in src/exports"
```

Mesh looks for `OPENCODE_SESSION_ID` first. If that is not set, it uses the newest OpenCode session in the folder.

## How do I ask a teammate from OpenCode?

```bash
mesh agents @priya
mesh read auth@priya
mesh ask auth@priya "where did session handling move?"
```

If Priya has not granted access yet:

```bash
mesh request @priya "where did session handling move after the auth refactor?" --agent auth
```

## How is an OpenCode session answered?

Like Codex and Cursor, an OpenCode parent is answered from a replay: a fresh Claude session seeded with the transcript, or Codex if Claude Code is not installed. The live OpenCode session is only read.

## FAQ

### Does OpenCode need its own Mesh skill path?

The installer puts the skill in `~/.agents/skills/mesh`, which the README lists for Codex, OpenCode, Antigravity and Cursor.

### What if Mesh cannot tell which OpenCode session I am in?

Run the command from the project folder you are working in. Mesh uses `OPENCODE_SESSION_ID` when it is set, otherwise the newest session in that folder.

### Can I take OpenCode off the Mesh without uninstalling?

Yes. `mesh unshare` stops sharing this session. `mesh off` takes every agent on the machine off the Mesh and stops the background worker.
