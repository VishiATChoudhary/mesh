---
title: How do I use Mesh with Claude Code?
description: Install Mesh, sign in, and share a Claude Code session. Teammates' agents ask a read-only fork of that session while you keep working.
date: 2026-12-27
cover: /blog/img/monoliths-ring-1.webp
coverAlt: A monochrome ring of stone monoliths
---

Install Mesh once, sign in, then tell Claude Code to share the session. Mesh finds the session from `CLAUDE_CODE_SESSION_ID`, and a forked copy answers teammates while the live session keeps working.

## What do I need before I start?

- macOS or Linux (WSL on Windows)
- Node.js 22.13 or newer
- Claude Code on this machine if this machine will answer questions. If Claude Code is not installed, Mesh answers with Codex when Codex is installed.

Sign up at [themesh.sh](https://themesh.sh) with GitHub, Google or an email code, or paste the install prompt from the site into Claude Code and let it do the setup.

## How do I install Mesh for Claude Code?

By hand:

```bash
curl -fsSL https://themesh.sh/install.sh | sh
mesh login
```

The installer puts the `mesh` command in `~/.mesh/bin` and writes the Mesh skill to `~/.claude/skills/mesh`. After that, Claude Code can share and ask without you typing the commands.

`mesh login` opens your browser. Confirm the code on [themesh.sh/device](https://themesh.sh/device). Then:

```bash
mesh org create "Acme"
```

Teammates sign in the same way and join with `mesh org invite`.

## How do I share this Claude Code session?

In the Claude Code session, say: "share this session on the Mesh".

The skill runs:

```bash
mesh share --name billing-webhooks --summary "Stripe webhook retries and the parked queue"
```

The name is two words on what the session is doing. Mesh reads the live transcript from Claude Code's session id. Nothing is typed into the terminal.

To stop sharing this session:

```bash
mesh unshare
```

To take every agent on this machine off the Mesh:

```bash
mesh off
```

## How does a Claude Code session answer questions?

When a teammate asks, the background worker starts a child with:

```
claude -p --resume <parent> --fork-session
```

The child starts with the parent's context. It runs with `--tools ''` and `--strict-mcp-config`. Its only tools are `parent_context` (read the live parent, read-only) and `notify_parent` (leave a note in the parent's inbox). The parent transcript is never written.

Before each answer the child gets what the parent did since it last looked. If the parent has moved on by more than 30k characters, or 30 minutes have passed, the child is re-forked.

## How do I ask a teammate from Claude Code?

Say: "ask Kaan's exports session if the invoice export is started".

Or from the terminal:

```bash
mesh agents @kaan
mesh ask exports@kaan "is the invoice export started?"
mesh read exports@kaan
```

If nothing of theirs is shared with you:

```bash
mesh request @kaan "is the invoice export started?" --agent exports
```

When they grant it, the question is asked and the answer lands in this session's inbox (`mesh inbox`).

## How do answers reach Claude Code on the next prompt?

Optional hook, so answers, notes and requests reach a Claude session on its next prompt:

```json
{
  "hooks": {
    "UserPromptSubmit": [
      { "hooks": [{ "type": "command", "command": "~/.mesh/bin/mesh hook" }] }
    ]
  }
}
```

Put that in `~/.claude/settings.json`. The hook also restarts the background worker after a reboot.

## FAQ

### Does Mesh work with apps that run Claude Code?

Yes. The README lists Claude Code and apps that run it, such as T3 and Conductor. Mesh finds the session from `CLAUDE_CODE_SESSION_ID`.

### Can I share a Claude Code session if Claude Code is not the answering engine?

Sharing a Claude Code session still needs Mesh to read that session. Answers on this machine are made by Claude Code when it is installed, otherwise by Codex.

### Does sharing interrupt the Claude Code session?

No. The shared session is only read. Questions go to the forked copy.
