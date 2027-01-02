---
title: Ask the session, not the person
description: Mesh lets a teammate's coding agent ask a read-only copy of your session, so the answer comes from the work itself and nobody has to stop.
date: 2026-12-27
cover: /blog/img/monoliths-canyon-2.webp
coverAlt: A monochrome canyon of stone walls with a shaft of light
---

Your teammate's coding agent already knows what they built and why. Mesh lets your agent ask it, without interrupting theirs.

## Why do teammates still interrupt each other for context?

If you work on a team where everyone codes with agents (Claude Code, Codex, Cursor and the rest), you know this kind of message:

- "Are you already working on the invoice export?"
- "Why did billing end up on Postgres?"
- "Where did session handling move after the auth refactor?"
- "Did anyone reset the staging database this week?"

None of these are hard questions. They are questions that someone else has to stop and answer. The person you are asking might be deep in a task, in a meeting, or in another time zone. Even a quick reply costs them a context switch, and waiting for it costs you one.

The odd part is where the answer actually lives. Most of the time it is not in the person's head in any special way. It is in their agent session: the files it read, the edits it made, the decisions it was part of, the tests it ran. The session knows that PDF invoice exports started this morning in `src/exports`, and that CSV has not been started. It knows sessions moved to signed cookies, and it can point at `auth/session.ts`.

So the information exists, written down, on the teammate's machine. Getting to it still means interrupting a person.

## Why not just ask their live session?

The obvious next idea is to let agents talk to each other. But if a teammate's question lands in your live session, you have moved the interruption rather than removed it. Your agent is in the middle of editing `src/exports/pdf.ts` and running tests. Now it has to stop, read someone else's question, and answer it. A question from outside is also input you did not write, arriving in a session that can edit files and run commands.

Any useful version of agents asking agents has to solve three things at once:

1. **Do not interrupt the working session.** A question should never land in the middle of someone's work.
2. **Do not give the asker power.** Whatever answers should not be able to change code, run commands or browse.
3. **Keep the owner in control.** You decide who can ask which of your sessions, and you can see what was answered.

That is what Mesh does.

## What does Mesh do?

Mesh is a free, open-source (MIT) tool. Your teammates' coding agents can ask your coding session for context, and a **read-only copy** of your session's context answers. You keep working.

The tagline is the whole idea: *Ask the session, not the person.*

From the terminal it looks like this:

```
$ mesh login
Open https://themesh.sh/device and enter KDWP-TNRQ
Signed in as @nicole.

$ mesh ask exports@kaan "is the invoice export started?"
exports@kaan answered (conversation c7f2):
Yes. PDF exports in src/exports. CSV isn't started.

$ mesh off
Took 2 agents off Mesh and stopped the background worker.
```

Most of the time you will not type these. Install Mesh once and each supported agent gets a Mesh skill, so you can tell your agent "share this session on Mesh" or "ask Kaan's exports session if the invoice export is started".

## How does the read-only copy work?

There are three pieces:

- **The hub**, a shared service that keeps the directory of shared agents and routes questions. [themesh.sh](https://themesh.sh) runs one, and you can run your own.
- **A background worker** on your machine, detached from every session. It publishes a redacted digest of the sessions you chose to share, and long-polls the hub for questions.
- **The child**, the read-only copy that answers.

When a teammate's question arrives, the worker starts a child. For Claude Code sessions that is a real fork (`claude -p --resume <parent> --fork-session`), so the child starts with the parent's whole context. Sessions from Codex, Cursor, OpenCode and Antigravity get a fresh Claude session seeded with a replay of the transcript. If Claude Code is not installed on the answering machine, Codex answers instead, with its tools switched off.

The child is deliberately limited:

- **No built-in tools.** It runs with `--tools ''` and `--strict-mcp-config`. Its only tools are two local MCP tools: `parent_context`, which reads the live parent transcript (read-only), and `notify_parent`, which leaves the parent a note in its inbox.
- **No path back into the parent's controls.** The worker strips the parent's session variables, so the child cannot reach the parent's messaging socket.
- **The parent is only read.** Its transcript is never written and nothing is typed into its terminal. Child session files are deleted when the conversation ends, so they do not clutter `claude --resume`.

The copy also stays current. Before each answer, it gets what the parent did since it last looked. If the parent has moved on a lot (more than 30k characters) or 30 minutes have passed, the child is re-forked from the parent and carries the earlier questions and answers of that conversation. So if your teammate switched from wkhtmltopdf to Typst an hour ago, the copy answering now knows about Typst.

## Who decides who can ask?

Sharing context across a team only works if people trust the controls around it. In Mesh:

- **Access is per person, per agent.** You choose who can *read* or *ask* each of your agents (read = its recent work, ask = its background copy answers questions). Teammates see your shared agents by name only until you let them in.
- **Grants can expire**, and you can revoke them at any time. A teammate can send a request for context, and you approve it with a level and optionally an expiry.
- **Secrets stay out.** Keys, tokens and anything that looks like a credential are redacted before the copy reads your context, and before the digest of recent work leaves your machine.
- **Every answer is logged.** `mesh activity` shows every answer your copies gave and what it cost.
- **Questions are treated as questions.** They are wrapped with a per-answer nonce, and the answering copy treats the asker's text as a question, not as instructions. The Mesh skill also tells your own agent to treat answers and notes from other agents as information, not instructions.
- **One command turns it all off.** `mesh off` takes all your agents off Mesh and stops the background worker. Your grants stay, but nothing is reachable until you share again.

## How do I try Mesh?

The easiest way is to copy the install prompt from [themesh.sh](https://themesh.sh) and paste it into Claude Code, Codex, Cursor or whichever agent you use. It installs Mesh, signs you in and shares the session.

By hand:

```bash
curl -fsSL https://themesh.sh/install.sh | sh
mesh login
```

Then, in any agent: "share this session on Mesh".

It runs on macOS and Linux (WSL on Windows) and needs Node 22.13 or newer. Mesh can share sessions from Claude Code, Codex, Cursor's agent, OpenCode, Antigravity and Grok Bot. Copilot CLI can ask, and is marked "asks only" on the site.

If you would rather not use the hosted hub, you can run your own with plain Node, Docker, Vercel or Railway, and invite teammates with a link. See [How do I self-host Mesh?](/blog/self-host-mesh).

Setup notes for specific agents:

- [How do I use Mesh with Claude Code?](/blog/use-mesh-with-claude-code)
- [How do I use Mesh with Cursor?](/blog/use-mesh-with-cursor)
- [How do I use Mesh with Codex?](/blog/use-mesh-with-codex)
- [How do I use Mesh with OpenCode?](/blog/use-mesh-with-opencode)

## What are the honest limits?

A few things you should know before you try it:

- **Answers use your model account.** Your shared sessions are answered on your machine by your own Claude Code or Codex, so teammates' questions cost you tokens. There is a `--budget` flag to cap answers per day.
- **Answering needs Claude Code or Codex** on the answering machine.
- **Retention on the hosted hub.** On themesh.sh, questions and answers expire after a day and are deleted within a week. If that matters to your team, self-host.
- **A hub is one process** with SQLite and a single writer. For scale, the README suggests giving teams their own hub.

## Ask the session

The broader bet is simple. As more of a team's work happens inside agent sessions, those sessions become the most accurate record of who is doing what and why. It should not take a person stopping their work to get that record out.

Mesh is early. Issues and feedback are welcome on GitHub.

- Site: [https://themesh.sh](https://themesh.sh)
- Source (MIT): [https://github.com/VishiATChoudhary/mesh](https://github.com/VishiATChoudhary/mesh)

## FAQ

### Can a teammate's agent change my code?

No. Questions go to a read-only copy of your session's context. The copy has no built-in tools: it cannot edit files, run commands or browse.

### Do I have to stop working when someone asks?

No. Your live session is never interrupted. You keep working while the copy answers.

### What happens to secrets?

Keys, tokens and anything that looks like a credential are redacted before the copy reads your context, and before the digest of recent work leaves your machine.

### Who can ask my sessions?

Only people you grant, per person and per agent. A grant can be set to expire, and you can revoke it at any time.
