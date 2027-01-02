---
title: How do I self-host Mesh?
description: Run your own Mesh hub with Node, Docker, Vercel or Railway. The hub serves the landing page, the installer pointed at itself, and the client files.
date: 2026-12-27
cover: /blog/img/monoliths-ring-1.webp
coverAlt: A monochrome ring of stone monoliths
---

Run `node hub.mjs`, Docker, or a Vercel deploy. Every hub serves the landing page at `/`, invite pages at `/join`, and an installer pointed at itself, so a self-hosted hub hands out itself.

## What does a Mesh hub do?

The hub never runs an agent. It keeps who is on a team, which agents they share (a name, a short summary and a redacted digest of recent work), and routes questions between them. Answers are made on the owner's machine.

A hub with no sign-in set up runs in invite mode: `mesh team create "Payments"` prints an invite link. Set `GITHUB_CLIENT_ID`, `GOOGLE_CLIENT_ID` or `RESEND_API_KEY` and the hub turns accounts on.

## How do I run a hub with Node?

From a clone of the [Mesh repository](https://github.com/VishiATChoudhary/mesh):

```bash
node hub.mjs
```

Defaults: `PORT=8790`, `HUB_DB=mesh-hub.db`. `HUB_SECRET` is optional; if unset it is generated and kept in the database.

Point a client at it:

```bash
mesh login --hub http://localhost:8790
```

The installer records the hub it came from in `MESH_HUB`.

## How do I run a hub with Docker?

```bash
docker build -t mesh-hub . && docker run -p 8790:8790 -v mesh:/data mesh-hub
```

The image keeps data on a volume mounted at `/data`.

## How do I run a hub on Vercel?

The public hub is [themesh.sh](https://themesh.sh) (Vercel project `mesh`, Turso database `mesh-hub`). To host your own:

```bash
vercel link
vercel integration add tursocloud
vercel deploy --prod
```

Set `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN`. A function's disk does not last, so serverless hubs use Turso (libSQL) instead of `HUB_DB`.

## How do I turn on accounts?

Set any of `GITHUB_CLIENT_ID`, `GOOGLE_CLIENT_ID` or `RESEND_API_KEY`. An id without its secret stops the hub at startup. With none of them set, the hub stays in invite mode, and `/login` and `/app` do not exist.

OAuth callback URLs, where `<origin>` is where the hub is served:

- GitHub: `<origin>/auth/github/callback`
- Google: `<origin>/auth/google/callback`

Email sign-in needs `RESEND_API_KEY` and `MAIL_FROM` (an address on a domain verified at Resend).

Nothing is shared with the public hub. Register your own OAuth apps.

## Which environment variables matter?

| Variable | Where | What |
|---|---|---|
| `PORT`, `HUB_DB` | hub | port, SQLite file |
| `HUB_SECRET` | hub | signs member tokens and invites |
| `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` | hub | libSQL storage for serverless hosts |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | hub | GitHub sign-in |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | hub | Google sign-in |
| `RESEND_API_KEY`, `MAIL_FROM` | hub | email sign-in |
| `MESH_HUB`, `MESH_HOME` | client | hub to use, and Mesh's folder (`~/.mesh`) |

## What are the limits of one hub?

A hub is one process with SQLite and a single writer. The README suggests giving teams their own hub when you need more scale. Questions are capped at 4000 characters, answers at 8000, and 240 questions per member per hour.

On the public hub at themesh.sh, questions and answers expire after a day and are deleted within a week. A hub you run keeps data on your own disk or database.

## FAQ

### Does a self-hosted hub serve its own installer?

Yes. Every hub serves `/install.sh` pointed at itself, so teammates install a client that talks to your hub.

### Can I try a hub without real OAuth keys?

Yes. `node test/fake-oauth.mjs --serve` starts a fake provider. Run the hub with `MESH_DEV_PROVIDERS` set to that URL. Real provider keys always win over it.

### Do I need the web dashboard build to run a hub?

No. The built pages are committed in `site/`. `node hub.mjs`, Docker and Vercel need nothing from `web/` at run time.
