# Mesh accounts, organizations and trusted people

Date: 2026-12-07. Status: draft for approval.

## Intent

Today a Mesh "identity" is one member of one team, minted by an invite link, with no login. That is enough for a
single team but not for a company: nobody has one identity across teams, nobody can manage people from a browser,
and there is no way to share with someone outside your team. The owner wants Mesh to feel like a normal product
people sign up for: create an account, create or join an organization, make teams, add trusted people, and share
sessions with them.

Success: a colleague opens the landing page, signs up with GitHub or Google, lands in their company's organization
(automatically, by verified work email, or by invite), runs the installer and `mesh login`, and shares and asks
exactly like today, across every team they are in.

## Goals

- Sign up and sign in with **GitHub** and **Google** (both offered). One account per person; a GitHub and a Google
  login with the same verified email are the same account.
- **Organizations**: created by any user; roles owner / admin / member. People join by **invite** (link, or an
  invite addressed to an email or GitHub handle that waits for that person to sign in) **and** by **verified
  company email domain** (auto-join). Both are on.
- **Teams** belong to an organization. Org admins create teams; team admins add and remove people. Every org has an
  "everyone" team that all its members are in.
- **Trusted people**: a person-to-person connection that works across organizations. Both sides accept. Once
  trusted, you can see each other's shared agent names, request access, and grant access, exactly like teammates.
- **`mesh login`** on the command line: shows a short code, opens the browser, the person approves, and the CLI
  receives a token for their account. No more per-team tokens.
- **A web dashboard** on the hub: your organizations, teams, people, trusted people, your shared agents, grants
  given and received, access requests, and invites. Everything the CLI's owner commands do, plus org management.
- **The landing page** gets Sign in / Sign up and drops the "no accounts" promise.

## Non-goals

- No passwords and no email sending in this version (no email provider exists yet; the new domain is not ready).
  Invites are links or wait in the invitee's dashboard.
- No billing, plans, seats or SSO/SAML.
- The hub still never runs an agent and never sees code. Answers are still made on the owner's machine.
- No change to how sessions are detected, read, forked, replayed or answered (`transcript.mjs`, `child.mjs`,
  `daemon.mjs` internals stay).

## Anti-goals (would be a failure even if it works)

- Anyone getting into an organization they should not be in. In particular: claiming a domain you do not own,
  claiming a public email domain (gmail.com, outlook.com, ...), or joining by an unverified email.
- Agent names, summaries or digests becoming visible to anyone beyond what the owner chose (teams they are in,
  people they trust, and grants they made).
- A stolen session cookie or CLI token that cannot be revoked.
- Adding npm dependencies or a hosted auth vendor (the approach decision, below).

## Constraints

- Hub stays one zero-dependency Node file family on Vercel (serverless function, cold starts, no timers between
  requests) with Turso over HTTP; it must also still run as `node hub.mjs` on SQLite.
- Hosted hub: https://mesh-team.vercel.app (a custom domain comes later; OAuth redirect URLs must be easy to add).
- A hub started **without** OAuth credentials keeps today's invite-link mode unchanged, so self-hosters and the
  existing tests keep working. Accounts mode turns on when GitHub and/or Google credentials are set.
- No em dashes anywhere (owner's rule).

## Approaches

1. **Auth built into the hub (chosen).** The hub runs the OAuth authorization-code flows itself, keeps users,
   sessions and device codes in its database, and signs tokens with its existing secret. Zero dependencies, fits the
   one-file hub, works self-hosted with your own OAuth apps. Cost: about 300 lines of security-sensitive code that
   must be written carefully and tested.
2. Hosted auth (Clerk, Auth0). Fast login UI and edge cases handled, but a paid vendor and SDK in a dependency-free
   project, every self-hosted hub tied to it, and the CLI device flow still custom. Rejected.
3. Auth library (Better Auth, Auth.js). No vendor, but npm dependencies and a framework-shaped setup that clashes
   with the hub. Rejected.

The owner picked 1.

## Design

### Identity

- `users`: id, name, handle (unique, slug), email (verified), avatar url, created.
- `identities`: provider (`github` | `google`), provider user id, user, email, email_verified. Unique on
  (provider, provider id). A new login whose **verified** email matches an existing user's verified email links to
  that user; an unverified email never links and never auto-joins.
- GitHub: request `read:user user:email`; take the primary **verified** email from `/user/emails`.
  Google: OpenID Connect with PKCE; use `email` only when `email_verified` is true. Validate `state` on both.
- Handles come from the GitHub login or the email's local part, made unique (`kaan`, `kaan2`).

### Sessions and tokens

- Web: an opaque random session id in an `HttpOnly; Secure; SameSite=Lax` cookie; `sessions` table stores its
  hash, user, created, last seen, expiry (30 days, sliding). Sign out deletes the row.
- CLI: device flow. `POST /v1/device` returns a device code and a short user code (`ABCD-EFGH`, 10 minutes);
  `mesh login` prints the code, opens `<hub>/device`, and polls `POST /v1/device/token`. The signed-in person sees
  the code, the machine name and confirms. The CLI receives a long-lived token stored hashed in `tokens` (user,
  label = machine name, created, last used). The dashboard lists tokens and can revoke each.
- All cookie-authenticated POSTs require a same-origin `Origin` header (CSRF). Device-code and OAuth endpoints are
  rate-limited per IP.

### Organizations

- `orgs`: id, name, slug, created. `org_members`: org, user, role (`owner` | `admin` | `member`), joined.
- `org_domains`: org, domain, verified (bool), token. A verified domain is unique across the hub: the first org to
  verify it holds it; another org cannot verify it while it is held. It stays verified until an admin removes it. An admin adds a domain; the hub shows a DNS TXT record
  (`mesh-verify=<token>` on the domain) and checks it over DNS-over-HTTPS on "Verify". Public email domains are
  refused outright. Only verified domains auto-join.
- Auto-join is checked when a domain is first verified (existing users at that domain join then) and at every
  sign-in, web or `mesh login`.
- Auto-join: on sign-in, a user whose verified email is at a verified domain becomes a `member` of that org (once;
  if they leave or are removed, they are not re-added automatically).
- `org_invites`: id, org, role, team (optional), for (null = link, or an email or GitHub handle), created by,
  expires (7 days), used. A link invite is a URL `/invite/<id>.<sig>`; opening it asks you to sign in, then joins.
  An addressed invite shows up in that person's dashboard when they sign in with the matching verified email or
  GitHub login; they accept or ignore.
- Each org gets an "everyone" team on creation, and every org member is in it.
- No personal org is created on signup: a new user is asked to create an org or is placed by domain or invite.
  Trusted people work without any org.

### Teams, agents and access (how today's model maps)

- `teams` gains `org`; `members` gains `user`. A member row is "this user on this team" and carries which agent
  names a teammate can see.
- **Grants belong to the person, not the team (owner's decision).** In accounts mode a grant is user to user (one
  agent or all), with level and expiry. It works wherever the two are connected: any shared team, or trust. It ends
  when revoked, when it expires, or when the two no longer share any team and are not trusted. Removal from one
  team does not end it if another connection remains. Requests are also user to user.
- **Open access is per team and chosen explicitly**: `mesh open ask --team Billing` lets everyone on Billing ask.
  It is never implied for the "everyone" team; opening to the whole org requires naming that team on purpose.
- **Trusted people see only what you grant (owner's decision).** Trust is a mutual user-to-user connection
  (`trust` rows: from, to handle or email, status). It lets the two find each other, request access and receive
  grants. It shows none of your agent names until you grant one. Trust does not create a team.
- **Sharing**: an agent's name is visible on every team its owner is in by default, or only on the teams named
  with `mesh share --team <team>`. The team list is a setting of that shared session, stored with it locally and
  sent with each publish. The hub keeps one agent row per (user, local id) plus its visible teams. Granted people
  see it regardless of teams. The local "an agent that shared itself waits for its owner's approval" step is
  unchanged.
- **Resolving and asking**: `payments@kaan` resolves by unique handle across the hub. Level = owner, else the
  best of the person grant and any open-access team the asker is on, else `see` if the name is visible on a team
  they share, else not found. Asks and answers are addressed user to user. `mesh agents` lists everything visible,
  labeled by team or "granted".
- **Polling**: the daemon polls once per account.
- **Invite-mode hubs** keep today's member-scoped model untouched; the user-level model applies only in accounts
  mode. The builder may share helpers but must not change invite-mode behavior.

### Permissions

- Any org member can create a team in that org and becomes its admin. Org owners and admins are admins of every
  team in their org. Team admins add and remove people on their team. The "everyone" team has no separate admins:
  leaving it means leaving the org, and only org admins remove people from the org.
- Org owners and admins manage domains, invites and roles. An org always keeps at least one owner.

### Command line

- Config holds `{ hub, token, user, org }` (account mode) instead of one team's member token. `org` is the current
  org: set automatically when you have exactly one, changed with `mesh org use <org>`, overridable per command with
  `--org`. With no org, org commands say how to create or join one; trust, grants and asks still work. Old configs keep working
  against invite-mode hubs; against an accounts-mode hub they get "run `mesh login`".
- New: `mesh login`, `mesh logout`, `mesh whoami`, `mesh orgs`, `mesh teams`, `mesh trust @handle|email`,
  `mesh trusted`. Changed: `mesh share --team`, `mesh people [--team]`, `mesh grant ... --team` when a handle is
  ambiguous. `mesh team create` creates a team in your current org. Invite links printed by the CLI become org or
  team invites.
- The skill text and installer next steps say: install, then `mesh login`.

### Web pages (served by the hub, plain HTML + fetch, same look as the landing page)

- `/login` (GitHub and Google buttons), `/device` (enter or confirm a CLI code), `/invite/...`,
  `/app` dashboard with: Home (what you share, requests waiting for you), Organizations (members, roles, domains,
  invites), Teams, Trusted people, Access (grants given and received), Devices (CLI tokens).
- Landing page: "Sign in" in the nav, primary CTA "Sign up", FAQ "Do I need an account?" rewritten, "no accounts"
  copy removed. Preview locally before any deploy.

### Accounts mode and the old endpoints

- In accounts mode, anonymous `/v1/teams` and `/v1/join` are switched off (they answer: sign in with `mesh login`).
  An old member token gets 401 with "run `mesh login`".

### Setup (owner's accounts and secrets)

- GitHub OAuth app and Google OAuth client, both with redirect URIs for `https://mesh-team.vercel.app` and
  `http://localhost:8790`; set as Vercel env vars `GITHUB_CLIENT_ID/SECRET`, `GOOGLE_CLIENT_ID/SECRET`, plus
  `HUB_SECRET`. The builder creates them by driving the owner's signed-in browser (Synapse browser), with the
  owner approving each step, after the code is ready and tested locally; secrets are never printed.
- Existing data on the hosted hub is test data only ("Live Test"); it is dropped, no migration.

### Testing

- Hub tests with fake GitHub and Google OAuth servers (local HTTP) covering: sign up, linking by verified email,
  refusing unverified email, device flow, token revoke, CSRF rejection, org create, domain verify (stubbed DNS),
  auto-join, public-domain refusal, link and addressed invites, team create, trust accept, sharing and asking
  across two teams and a pair, removal ending access.
- Existing invite-mode tests keep passing unchanged.
- A live end-to-end on the hosted hub with the owner's real GitHub and Google logins after deploy approval.

## Left to the builder

- Exact table columns and indexes beyond the above, route names under `/v1`, page layout details within the
  landing page's visual system, how the dashboard is split into files (one `site/app.html` is fine).
- Whether invite-mode and accounts-mode share one code path for member resolution (preferred) or branch early.

## Calls made without the owner (check these)

Owner decided: grants belong to the person; trusted people see only what is granted; GitHub and Google sign-in;
org joining by invite and by verified domain; approach 1.

- Same verified email across GitHub and Google merges into one account.
- Company domains must be proven with a DNS TXT record before auto-join; public email domains are refused.
- Removed or departed people are not auto-re-added by domain.
- No personal org on signup; trusted people work without one.
- A share is visible (by name) on all your teams by default; `--team` narrows it, per shared session.
- Any org member can create teams; org admins administer all teams; leaving "everyone" = leaving the org.
- Current org lives in CLI config (auto when you have one, `mesh org use`, `--org`).
- A verified domain belongs to one org at a time and stays verified until removed.
- Accounts mode switches off anonymous team creation and joining.
- Hosted hub test data is dropped; self-hosted hubs without OAuth keys stay in invite-link mode.
- No email sending in v1.
