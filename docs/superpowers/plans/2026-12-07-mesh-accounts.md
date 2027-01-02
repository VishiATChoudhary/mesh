# Mesh Accounts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** People sign up with GitHub or Google, belong to organizations and teams, trust people outside their org, sign the CLI in with `mesh login`, and share and ask exactly like today, with grants that belong to the person.

**Architecture:** The hub gets an "accounts mode" that turns on when OAuth credentials are configured. New focused modules hold accounts (users, OAuth, sessions, device flow), organizations (orgs, domains, invites, teams, trust) and user-level access (agents, asks, grants, requests, open access). Invite mode (no OAuth keys) keeps today's code untouched. The CLI and daemon keep their request shapes; a token is either an old member token or an account token.

**Tech Stack:** Node 22.13+ ESM, zero dependencies, `node:sqlite` locally and Turso over HTTP on Vercel (existing `db` adapter in `hub.mjs`), `node:test`.

**Spec:** `docs/superpowers/specs/2026-12-07-mesh-accounts-design.md`

## Global Constraints

- Zero npm dependencies; no hosted auth vendor.
- Hub must run on Vercel (serverless, no timers between requests) with Turso, and as `node hub.mjs` on SQLite.
- Accounts mode is on when `GITHUB_CLIENT_ID` or `GOOGLE_CLIENT_ID` is set (or `createHub({ providers })` in tests). Without them the hub behaves exactly as today and every existing test passes unchanged.
- Never an em dash in code, comments, copy, commits or docs.
- Secrets (client secrets, tokens, cookies) are never logged or printed; tokens and session ids are stored only as SHA-256 hashes.
- Site changes are previewed locally (`python3 -m http.server 8787` in `site/`, or the hub on 8790) in the Synapse browser and deployed only after the owner says so.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; work on branch `accounts` off `standalone`, never `main`.

## Review Focus

- An OAuth callback with a missing, reused or foreign `state`: must be refused (400), no session created. Test in Task 2.
- A GitHub account whose only email is unverified, signing in when a user with that email exists: must create a separate user, never link, never auto-join. Test in Task 2.
- A cookie-authenticated POST from another origin (CSRF): must be refused (403). Test in Task 3.
- A second org trying to verify a domain already held, or anyone adding `gmail.com`: refused. Test in Task 4.
- Kaan removed from team A while still sharing team B with Ana: Ana's person grant still works; removed from both and not trusted: the grant stops working on the next request. Test in Task 6.

---

### Task 1: Accounts storage and mode switch

**Files:**
- Create: `accounts.mjs`
- Modify: `hub.mjs` (schema additions, `createHub` options, auth of bearer tokens)
- Test: `test/accounts.test.mjs`

**Interfaces:**
- Produces (from `accounts.mjs`):
  - `ACCOUNTS_SCHEMA` (SQL string): tables `users(id, name, handle UNIQUE, email, avatar, created)`, `identities(provider, pid, user, email, verified, PRIMARY KEY(provider, pid))`, `sessions(hash PRIMARY KEY, user, created, seen, expires)`, `tokens(hash PRIMARY KEY, id, user, label, created, used)`, `devices(code PRIMARY KEY, user_code UNIQUE, label, user, token, created, expires)`, `oauth_states(state PRIMARY KEY, provider, verifier, next, created)`.
  - `hash(s: string): string` (sha256 hex).
  - `providersFromEnv(env): { github?: {id, secret, authorize, token, api}, google?: {id, secret, authorize, token, userinfo} }` with real endpoint URLs as defaults.
  - `upsertUser(db, { provider, pid, email, verified, name, login, avatar }): Promise<user>` (links by verified email, unique handle).
  - `newSession(db, userId): Promise<string>` (raw id, 30-day expiry), `sessionUser(db, raw): Promise<user|null>` (slides expiry), `endSession(db, raw)`.
  - `newToken(db, userId, label): Promise<string>` (raw token prefixed `mt_`), `tokenUser(db, raw): Promise<user|null>` (updates `used`).
- Produces (from `hub.mjs`): `createHub({ ..., providers })`; `hub.accounts` boolean; requests authenticated as `me = { kind: 'member', ... }` (today) or `me = { kind: 'user', user }`.

- [ ] **Step 1: Write failing tests** in `test/accounts.test.mjs` with an in-memory hub created with `providers: { github: {...fake}, google: {...fake} }`:
  - `upsertUser` twice with the same `(github, 42)` returns the same id; a Google identity with the same verified email returns the same id; a GitHub identity with that email but `verified: false` returns a different id; handles `kaan`, `kaan2` are unique.
  - `newSession` then `sessionUser` returns the user; after `endSession` returns null; an expired row returns null.
  - `newToken` raw value is never stored (`SELECT hash FROM tokens` does not equal raw).
  - A hub created without providers reports `hub.accounts === false` and `POST /v1/teams` still works.
- [ ] **Step 2: Run** `node --test test/accounts.test.mjs`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `accounts.mjs` and wire `ACCOUNTS_SCHEMA` into `createHub` start; bearer auth tries member token first (`verify(bearer, 'member')`), then `tokenUser`. In accounts mode a member token returns 401 `{ error: 'Mesh now has accounts on this hub: run `mesh login`' }` (backticks inside the message are fine).
- [ ] **Step 4: Run** `npm test`. Expected: all tests pass, including every existing one.
- [ ] **Step 5: Commit** `git commit -m "Accounts: storage, sessions, CLI tokens, accounts mode switch"`.

### Task 2: GitHub and Google sign-in

**Files:**
- Modify: `accounts.mjs` (OAuth flows), `hub.mjs` (GET routes `/auth/github`, `/auth/google`, `/auth/<p>/callback`, POST `/auth/logout`, `/v1/me`)
- Create: `test/fake-oauth.mjs` (one local HTTP server acting as GitHub's authorize/token/API and Google's authorize/token/userinfo; configurable user and email verification per test)
- Test: `test/accounts.test.mjs`

**Interfaces:**
- Consumes: Task 1 functions.
- Produces:
  - `GET /auth/<provider>?next=/app` redirects (302) to the provider with `state` (random, stored in `oauth_states`, 10 min) and, for Google, PKCE `code_challenge` (S256).
  - `GET /auth/<provider>/callback?code&state` exchanges the code, fetches the profile (GitHub: `/user` and `/user/emails`, primary verified email; Google: userinfo, `email_verified`), calls `upsertUser`, runs `autoJoin(db, user)` (Task 4 provides it; until then a no-op export), sets cookie `mesh_session=<raw>; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=2592000` (omit `Secure` when the request is plain http on localhost), redirects to `next` (only same-origin paths starting with `/`).
  - `POST /v1/me` (cookie or token) returns `{ user: { id, name, handle, email, avatar }, orgs: [...] }`.
  - `startFake({ users }) -> { url, close, setUser(u) }` in `test/fake-oauth.mjs`.

- [ ] **Step 1: Write failing tests:** full GitHub round trip (follow redirects by hand with `fetch(..., { redirect: 'manual' })`) ends with a `mesh_session` cookie and `/v1/me` returning handle `kaan`; Google round trip with the same verified email yields the same user id; callback with an unknown `state` returns 400 and no `Set-Cookie`; reusing a consumed `state` returns 400; GitHub user with only unverified email creates a second user; `next=https://evil.example` redirects to `/app`; `POST /auth/logout` clears the cookie and `/v1/me` then returns 401.
- [ ] **Step 2: Run** `node --test test/accounts.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the flows in `accounts.mjs` (`startAuth(db, provider, cfg, next, origin)`, `finishAuth(db, provider, cfg, query, origin) -> user`) and the routes in `hub.mjs`. Redirect URI is `${origin}/auth/<provider>/callback`.
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Accounts: GitHub and Google sign-in"`.

### Task 3: CLI device flow, tokens and CSRF

**Files:**
- Modify: `accounts.mjs`, `hub.mjs`
- Test: `test/accounts.test.mjs`

**Interfaces:**
- Produces:
  - `POST /v1/device { label }` (no auth) -> `{ code, user_code: 'ABCD-EFGH', url: '<origin>/device', interval: 2, expires_in: 600 }`. User codes use letters without vowels-lookalikes (`BCDFGHJKLMNPQRSTVWXZ`).
  - `POST /v1/device/token { code }` -> `{ pending: true }` until approved, then `{ token, user }` once (row then deleted); `{ error: 'expired' }` 400 after 10 min.
  - `POST /v1/device/approve { user_code }` (cookie only) -> `{ ok, label }`.
  - `POST /v1/tokens` (cookie) -> `{ tokens: [{ id, label, created, used }] }`; `POST /v1/tokens/revoke { id }`.
  - Every cookie-authenticated POST requires `Origin` equal to the request origin, else 403 `{ error: 'cross-site request refused' }`. Token-authenticated (CLI) POSTs are exempt.
  - Rate limit: at most 20 `/v1/device` and 60 `/auth/*` per IP per 10 minutes (`x-forwarded-for` first entry), 429 beyond.

- [ ] **Step 1: Write failing tests:** device round trip (create, poll pending, approve with cookie, poll returns token, second poll 400), token works as bearer on `/v1/me`, revoke makes it 401; approve with a wrong `Origin` header returns 403; 21st `/v1/device` from one IP returns 429.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** The rate limiter stores counts in a `ratelimit(key, window, n)` table (serverless instances share nothing in memory).
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Accounts: device sign-in for the CLI, token revocation, CSRF and rate limits"`.

### Task 4: Organizations, domains and invites

**Files:**
- Create: `orgs.mjs`
- Modify: `hub.mjs` (mount org routes in accounts mode)
- Test: `test/orgs.test.mjs`

**Interfaces:**
- Consumes: `me = { kind: 'user', user }`.
- Produces (`orgs.mjs`):
  - `ORGS_SCHEMA`: `orgs(id, name, slug UNIQUE, created)`, `org_members(org, user, role, joined, PRIMARY KEY(org, user))`, `org_left(org, user)` (people who left or were removed; never auto-rejoined), `org_domains(org, domain, verified, token, PRIMARY KEY(org, domain))` with a partial unique index on `domain WHERE verified = 1`, `org_invites(id, org, role, team, for_kind, for_value, by, created, expires, used)`; `teams` gains `org`, `everyone`, and `members` gains `user` (ALTERs that ignore "duplicate column").
  - `PUBLIC_DOMAINS` (Set): gmail.com, googlemail.com, outlook.com, hotmail.com, live.com, yahoo.com, icloud.com, me.com, proton.me, protonmail.com, aol.com, gmx.de, gmx.net, web.de, yandex.com, mail.com.
  - `autoJoin(db, user)`: joins every org holding a verified domain equal to the user's verified email domain, unless in `org_left`; also adds them to that org's everyone team.
  - `orgRoutes(db, { resolveTxt })`: `orgs` (list mine), `org/create {name}` (creator becomes owner; creates the everyone team), `org/members {org}`, `org/role {org, user, role}`, `org/remove {org, user}` (admin+; never the last owner; records `org_left`; ends their team memberships in the org), `org/leave {org}`, `org/domain/add {org, domain}` -> `{ txt: 'mesh-verify=<token>' }`, `org/domain/verify {org, domain}` (checks `resolveTxt(domain)` contains the record; on success runs `autoJoin` for existing users at that domain), `org/domain/remove`, `org/invite {org, role, team?, for?}` -> `{ invite: { id, url } }` (`for` is an email or `@githubhandle`; omitted = link), `invites` (addressed to me, pending), `invite/accept {id}` (link invites carry `id.sig` signed with the hub secret).
  - `resolveTxt` defaults to DNS-over-HTTPS `https://cloudflare-dns.com/dns-query?name=<d>&type=TXT` with `accept: application/dns-json`.

- [ ] **Step 1: Write failing tests** (`test/orgs.test.mjs`, users created directly with Task 1 helpers and tokens): create org -> creator is owner and in "everyone"; member cannot add a domain (403); adding `gmail.com` returns 400; verify fails without the TXT record and succeeds with a stubbed `resolveTxt`; a second org verifying the same domain gets 409; on verify an existing user at `acme.com` joins; a new user signing in at `acme.com` joins via `autoJoin`; a removed user does not rejoin on next sign-in; link invite accept joins as its role; addressed invite to `@kaan` shows in Kaan's `invites` and accepting joins; expired invite 400; removing the last owner 400.
- [ ] **Step 2: Run** `node --test test/orgs.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `orgs.mjs`; `createHub` accepts `resolveTxt` for tests; replace Task 2's `autoJoin` no-op with the real one and also call it after device-token issuance.
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Accounts: organizations, verified domains, invites"`.

### Task 5: Teams in orgs, permissions and trusted people

**Files:**
- Modify: `orgs.mjs`, `hub.mjs`
- Test: `test/orgs.test.mjs`

**Interfaces:**
- Produces routes: `teams/list {org?}` -> teams I am in (with org, everyone flag, my admin flag); `team/create {org, name}` (any org member; creator is team admin); `team/members {team}`; `team/add {team, user}` (team admin or org admin/owner; target must be an org member); `team/remove {team, user}` (same; the everyone team refuses with "remove them from the org instead"); `team/leave {team}`.
- `TRUST_SCHEMA`: `trust(id, a, b, status, created)` with `a` the asker; `trust/request {to}` (`to` is `@handle` or email; pending until the other side accepts; an email that has no user yet waits and matches on sign-up), `trust/accept {id}`, `trust/decline {id}`, `trust/list` -> `{ trusted, incoming, outgoing }`, `trust/remove {user}`.
- `connected(db, a, b): Promise<boolean>`: true when the two share any team or have accepted trust. Task 6 uses it.

- [ ] **Step 1: Write failing tests:** member creates a team and is its admin; org admin can add to any team; plain member cannot add to someone else's team (403); everyone team refuses `team/remove`; trust request by handle, accept, `connected` true; trust by email to a not-yet-user matches when that email signs up; `connected` false for strangers.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Accounts: teams in organizations, trusted people"`.

### Task 6: Sharing, asking and access between people

**Files:**
- Create: `people.mjs` (user-level routes)
- Modify: `hub.mjs` (dispatch: in accounts mode with `me.kind === 'user'`, routes `publish agents read ask result poll answer grant grants revoke request requests respond open members leave` go to `people.mjs`; `teams` and `join` answer 403 "sign in with `mesh login`")
- Test: `test/people.test.mjs`

**Interfaces:**
- Consumes: `connected` (Task 5), asks table and long-poll `wait`/`wake` from `hub.mjs` (pass them in).
- Produces `peopleRoutes(db, { wait, wake, LIMITS })` with the same request and response shapes as today's routes, so `cli.mjs` and `daemon.mjs` need no change except the new fields:
  - Tables: `uagents(id = user:local, user, local, name, kind, project, summary, digest, updated, teams)` where `teams` is JSON array of team ids or null (= all my teams); `ugrants(id, owner, agent, agent_name, to_user, level, expires, created)`; `urequests(id, from_user, to_user, agent, agent_name, about, level, status, created, updated)`; `uopen(user, team, level, PRIMARY KEY(user, team))`. Asks reuse `asks` with user ids in `from_member`/`to_member` and `team` null.
  - `publish { agents: [{ local, name, kind, project, summary, digest, teams?: [teamName] }], gone }` (team names resolved to my team ids; unknown names 400).
  - Level rule (spec): owner; else best of an unexpired grant (only while `connected`) and `uopen` on a team both are on; else `see` when the agent is visible on a team both are on (`teams` null or containing it); else invisible. Trust alone shows nothing.
  - Addresses are `name@handle`; `agents` view adds `teams: [names]` or `granted: true`.
  - `grant { to: '@handle', agent, level, hours }` requires `connected`; `open { set, level, team }` requires `team` (name) when setting.
  - `members` lists people on my teams and trusted people with `{ handle, name, teams, trusted }`.

- [ ] **Step 1: Write failing tests** (three users; Ana and Kaan share teams A and B; Ana trusts Lee in another org): Kaan publishes `billing` with `teams: null`; Ana sees it (`see`), cannot read (403 with the `mesh request` hint); Kaan grants Ana ask; Ana asks, Kaan polls and answers, Ana gets the answer; Lee sees nothing; Kaan grants Lee read; Lee reads; Kaan removed from A: Ana still asks (via B); Kaan removed from B too: Ana's ask is 404/403 on the next request and a queued ask fails at delivery with 'access ended before it was answered'; `open ask --team B` lets every B member ask; publishing with `teams: ['A']` hides it from a B-only member; publish with an unknown team name 400; old member token against accounts hub 401 with "run `mesh login`"; `POST /v1/teams` anonymously 403.
- [ ] **Step 2: Run** `node --test test/people.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `people.mjs`, reusing `LIMITS`, `clean`, `slug`, `id` (export them from `hub.mjs` if needed).
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Accounts: sharing and asking between people, grants that belong to the person"`.

### Task 7: Command line

**Files:**
- Modify: `cli.mjs`, `common.mjs` (config shape helpers), `daemon.mjs` (send `teams` per share), `skill/SKILL.md`
- Test: `test/cli-accounts.test.mjs`

**Interfaces:**
- Consumes: Task 3 device endpoints, Task 4 to 6 routes.
- Produces commands:
  - `mesh login [--hub URL]`: POST `device`, print `Open <url> and enter <user_code>` (and try `open`/`xdg-open` on the URL unless `MESH_NO_BROWSER=1`), poll `device/token` every `interval` s until a token; save `{ hub, token, user, org }` (org auto when exactly one); `ensureDaemon()`; print `Signed in as @handle`.
  - `mesh logout` (revokes this token via `tokens/revoke` by id returned at login, deletes config token), `mesh whoami`.
  - `mesh orgs`, `mesh org use <slug>`, `mesh org create <name>`, `mesh org invite [--role admin] [--team T] [email|@handle]`, `mesh org domain add|verify <domain>`.
  - `mesh teams`, `mesh team create <name>` (accounts mode: in current org), `mesh team add|remove <team> @handle`.
  - `mesh trust @handle|email`, `mesh trusted`, `mesh trust accept|decline <id>`.
  - `mesh share --team A,B` stores `teams` on that share in `shares.json`; daemon `publish` sends it.
  - `mesh open ask --team B`; `mesh people` prints handles with their teams and a trusted marker.
  - `--org <slug>` overrides the current org on org commands.
  - In invite mode every command behaves exactly as today. Accounts mode is detected from `config().user` being present.
- Skill: replace the "join with an invite" setup lines with `mesh login`; mention `--team` on share and `--team` on open.

- [ ] **Step 1: Write failing tests:** spin up an accounts-mode hub with fake OAuth; `mesh login` (with `MESH_NO_BROWSER=1`) in a child process while the test approves the printed code via a cookie session; config saved without printing the token; `mesh whoami` prints `@ana`; `mesh org create Acme` then `mesh team create Billing`; second CLI user logs in, is added; `mesh share --team Billing` (fake Claude session as in `test/mesh.test.mjs`), `mesh grant billing @kaan --level ask`, Kaan's `mesh ask billing@ana "..."` returns the fake answer; `mesh logout` then `mesh whoami` says not signed in; all existing invite-mode CLI tests still pass.
- [ ] **Step 2: Run** `node --test test/cli-accounts.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "CLI: mesh login, organizations, teams and trust"`.

### Task 8: Web pages: sign in, device, invites, dashboard

**Files:**
- Create: `site/login.html`, `site/device.html`, `site/app.html` (dashboard incl. invite acceptance at `/invite/<id>`)
- Modify: `hub.mjs` (`serveStatic`: `/login`, `/device`, `/app`, `/invite/*`; `/app` without a session redirects to `/login?next=/app`)
- Test: `test/ui.test.mjs` (extend: each page's inline scripts parse; GET `/app` without cookie returns 302 to `/login?next=%2Fapp`; with cookie 200)

**Interfaces:**
- Consumes: `/v1/me`, `orgs`, `org/*`, `teams/*`, `team/*`, `trust/*`, `agents`, `grants`, `revoke`, `requests`, `respond`, `invites`, `invite/accept`, `tokens`, `tokens/revoke`, `device/approve` (all POST with `credentials: 'same-origin'`).
- Look: reuse the landing page's fonts, colors and components (copy the CSS variables block; no new design system). Dashboard sections: Home (my shared agents, requests to me, pending invites and trust requests), Organizations (members and roles, domains with the TXT value and a Verify button, invites with copyable links), Teams, Trusted people, Access (grants given and received with Revoke), Devices (CLI tokens with Revoke).
- Copy rules: no em dashes; plain sentences.

- [ ] **Step 1: Write failing tests** listed above.
- [ ] **Step 2: Run** `node --test test/ui.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** pages.
- [ ] **Step 4: Run** `npm test`. Expected: PASS. Then serve locally against an accounts-mode hub with fake OAuth (`node test/fake-oauth.mjs --serve` plus `MESH_DEV_PROVIDERS=<url> node hub.mjs`), sign in, click through every section in the Synapse browser, and show the owner.
- [ ] **Step 5: Commit** `git commit -m "Web: sign in, device approval, invites and the dashboard"`.

### Task 9: Landing page, installer and docs

**Files:**
- Modify: `site/index.html` (nav "Sign in", hero CTA "Sign up", remove "no accounts" copy in the footer line and FAQ "Do I need an account?", Get started steps become: Sign up, install, `mesh login`, share), `site/install.sh` (next steps: `mesh login`), `README.md` (accounts mode, env vars, self-hosting with your own OAuth apps, invite mode remains), the hub's header comment in `hub.mjs` (route list)
- Test: `test/ui.test.mjs` (index script parses; `grep` asserts no "no accounts" string and no em dash in `site/`)

- [ ] **Step 1: Write failing assertions** above.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Edit copy.** Keep the owner's pending local edits (hero "Share context between teammates, securely!", Nicole, logo fix).
- [ ] **Step 4: Run** `npm test`. Expected: PASS. Preview locally in the Synapse browser and wait for the owner.
- [ ] **Step 5: Commit** `git commit -m "Landing, installer and docs for accounts"`.

### Task 10: Go live (owner-approved steps)

**Files:** none in the repo except README notes if setup differs.

- [ ] **Step 1:** In the owner's Synapse browser: create a GitHub OAuth app (homepage `https://mesh-team.vercel.app`, callback `https://mesh-team.vercel.app/auth/github/callback`; a second dev app for `http://localhost:8790/auth/github/callback`). Owner approves.
- [ ] **Step 2:** In Google Cloud console (owner signed in): create or pick a project, OAuth consent screen (External, app name Mesh, scopes `openid email profile`), Web client with redirect URIs for both origins. Owner approves.
- [ ] **Step 3:** Set Vercel env vars on project `mesh` (production): `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `HUB_SECRET` (random 32 bytes), via `vercel env add` reading values from stdin so nothing is echoed.
- [ ] **Step 4:** Drop the test data: delete rows from `teams, members, agents, asks, grants, requests, open_access` on the Turso database (owner confirms first).
- [ ] **Step 5:** Owner says "deploy": `vercel deploy --prod`. Then live end to end: owner signs up with GitHub, creates an org, signs a second account in with Google, `mesh login` on this machine, share, grant, ask. Report results.
- [ ] **Step 6:** Push branch, open PR into `standalone` (or update PR #1 per owner), body ends with the Claude Code line.
