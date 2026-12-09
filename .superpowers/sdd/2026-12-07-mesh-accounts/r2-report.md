# R2 report: the dashboard in React

Branch `accounts`, not pushed. `npm test`: 104/104 pass.

## What was built

`/app`, `/invite/<id>` and `/app?invite=<id>` are now `site/app.html`, built from `web/app.html` and
`web/src/pages/app.tsx` + `web/src/pages/app/`. The hub serves every page with `script-src 'self'` (`INLINE_PAGES` is
gone from `hub.mjs`); signed-out redirects are unchanged. Same API calls as the old page, nothing else in the hub changed.

Every capability of the old dashboard is kept:

- Home: invitation from the URL (accept / not now, then Organizations), invitations for you, trust requests (accept,
  decline), requests to you (grant with level and agent, decline), what you share.
- Organizations: picker when you are in several, members with role change and remove, invite links (who, role, extra
  team) with copy, email domains (add, TXT value with copy, verify, remove), leave, new organization.
- Teams: per org, members (show, add, remove), leave, open access per team, new team.
- Trusted people: ask by @handle or email, accept, decline, withdraw, remove.
- Access: grants given (revoke), standing access per team, what you can reach (grants received with give up, agents
  open through teams), requests you sent with status. Granting moved into the access grid (any person, one agent or
  all, read or ask, 4 h / a day / a week / until revoked).
- Devices: tokens with sign out, `mesh login` to copy.
- Polling every 20 s unless you are typing; a new request, trust request or invitation raises a toast with Review.
  401 goes to `/login?next=<path+search+hash>` (`lib/api.ts` now keeps the hash too).

## Depictions, and why

- Your mesh (Home, `MeshMap.tsx`): you in the middle, your shared agents on an inner ring, the people you share a team
  with or trust on an outer ellipse, ordered by the bearing of the agents they reach so threads cross less. A thread
  per person and agent they reach, coloured and weighted by level (see dotted teal, read blue, ask violet), bowed
  outward so they run round you. Each person's own shared agents are satellites tinted by what you can do with them.
  A pending request is a dashed amber thread with a question travelling along it (SVG `animateMotion`), and the
  person pings: the only ambient motion, and it means someone is waiting. Point at or tab to a person or agent and
  the map keeps only their threads and the panel says why each exists ("you are both on Billing", "open access on
  Payments", "your grant on infra"). Levels are computed in `data.ts` `reachOf`, mirroring people.mjs `levelOf`.
- Counts (Rolling counter): waiting on you, agents you share (with online), people who reach them, agents you can
  read or ask. All counts of real data.
- Request cards: requester orb, a flowing amber thread to the agent chip, the question as a quote, Magnetic select for
  read/ask, agent picker, Grant / Decline.
- Access grid: people x your agents, each cell the level as the three-step ladder from the Badge, tinted by level
  (heat-map feel), with a small draining ring if a grant on it expires. Picking a cell opens why (team, open access,
  grants with revoke) and a grant form.
- Expiry rings: the hub returns when a grant ends but not when it began, so the ring cannot be a share of the grant's
  own life. It is the share left of the window it falls in (4 h, a day, a week, else a month), drains live, turns
  amber under 15 %, and the label states the exact time left and end. Grants without an end are a closed ring with
  an infinity mark. This is a derived picture and is documented in `bits.tsx`.
- Teams: Assignees-style orb stacks that fan out on hover and open the member panel; open access as a three-stop
  Liquid toggle (Off / Read / Ask) on each team card and in Access.
- Organizations: Magnetic select for roles (members and invitations), invite "who" field that reads back what the hub
  will do ("Anyone with the link, once", "Only GitHub @x", "Only a@b.c"), created links as green tickets with copy,
  domain verification as a Step player (Added, TXT record published, Verified; the pill fills while DNS is checked),
  leave with a red Slide to confirm.
- Trusted people: mutual trust as two orbs: apart with a dotted gap while waiting, a flowing amber gap when someone
  asks you, touching inside one capsule once both said yes; a ghost "?" orb for an email not on Mesh yet.
- Devices: machine cards (terminal tile, label, signed in, last used with a live dot if used in the last 15 min); sign
  out flips the card to a red Slide to confirm.
- Skipped on purpose: Stacked bars for answers over time and pulses for recent questions. No browser route returns
  question history (`poll` consumes asks and must not be called from the dashboard), so there is no honest data.

## Bencho blocks used (MIT, notices in `web/src/blocks/THIRD_PARTY.md`, each README says what changed)

- New: `rolling-counter/RollingNumber` (read-only odometer), `liq-toggle/LiquidLevel` (three stops, droplet takes the
  level colour, radio group), `magnet-select/MagneticSelect` (row of word chips, shove along the row, radio group),
  `step-player/StepTrack` (named steps, fill while checking, no play button).
- From R1: `slide-confirm` (leave org, sign out device; red via `.danger-slide`), `toast-stack` (all notifications).

## Safety and accessibility

- No `dangerouslySetInnerHTML` (test checks the app chunk). Destructive actions: Press twice (arms with a draining bar
  for 4 s, disarms on blur) for remove member, remove domain, revoke, give up, remove from team, leave team, remove
  trust; Slide to confirm for leaving an organization and signing out a device.
- Everything is a real button, link, select or radio group; arrow keys move Liquid toggle and Magnetic select; focus
  rings visible (checked with Tab in headless Chrome); map nodes are buttons with labels and the panel is a status
  region. Reduced motion: no travelling questions, pings, flowing dashes or rolling digits (checked for errors).
  Level text on the droplet uses `--on-ink` so it contrasts in both themes; mono agent logos invert in dark.

## Files

- New: `web/app.html`, `web/src/pages/app.tsx`, `web/src/pages/app/{App,Home,MeshMap,Orgs,Teams,Trust,Access,Devices,bits}.tsx`,
  `data.ts`, `app.css`; `web/src/blocks/{rolling-counter,liq-toggle,magnet-select,step-player}/`.
- Changed: `hub.mjs` (strict CSP on every page), `web/vite.config.ts` (`app` page), `web/src/lib/api.ts` (hash in
  `next`), `web/README.md`, `web/src/blocks/THIRD_PARTY.md`, `test/ui.test.mjs`, built `site/*.html` and `site/assets/*`.
- `site/app.css` is no longer used by any page; left in place because the hub's static route serves it (removing the
  route would be a hub change outside this task).

## Tests

`test/ui.test.mjs`: signed-in `/app`, `/device`, `/invite/<id>`, `/app?invite=` are built pages (scripts only from
`/assets`, files exist), CSP `script-src 'self'` without `unsafe-inline`, `frame-ancestors 'none'`, no-store; the app
chunk handles a malformed invite path (`decodeURIComponent` in a try), calls `invite/accept`, `trust/list`, `teams/list`,
`tokens/revoke`, `org/domain/verify`, `respond`, and has no `dangerouslySetInnerHTML`. Em dash check covers the new
assets. Full suite 104 pass.

Functional checks in headless Chrome against the dev hub: created an invite link (ticket with copy), set Billing open
access to Read and back to Off (toasts), armed a revoke, tabbed through the rail.

## Screenshots

`/tmp/mesh-shots/r2-<page>-<desk|mob>-<light|dark>.png`, 32 files: `home`, `orgs`, `teams` (Everyone expanded),
`trust`, `access` (a cell open), `devices`, `invite` (`/invite/i_demo.sig`), `focus` (map with a waiting person
focused). Desktop 1440 wide full page, mobile 390 at 2x. Tools: `/tmp/mesh-r2/plan.mjs`, `/tmp/mesh-r2/shoot.mjs`.

## Concerns

- The expiry ring is relative to a window, not the grant's real start (the API has no grant creation time). Adding
  `createdAt` to `grantView` would make it exact.
- The map lays out up to a dozen people well; with many more it gets dense (labels shorten on phones). A large org
  would want grouping by team or a cap with "and N more".
- One extra invite row was created in the dev DB by the functional check (an unused link for Analytical Engines).
- The invite banner cannot name the organization before you accept: no route previews an invitation.
- Vendor chunk unchanged in kind (react-dom + framer-motion); the app chunk is 64 KB (18 KB gzip).

## Review fixes (on top of 18563e5 and 8d7955c)

- Reach now matches the hub (people.mjs `levelOf`): a grant counts whenever the two are connected at all (any shared
  team or trust) and active, not only via a team where the agent shows. Grid, map, counts, the "why" text and the cell
  editor all use the same `reachOf`.
- Teams are matched by id. Additive hub change in `people.mjs`: `members` (per person) and the agent view now return
  `teamIds` next to `teams` (names kept for the CLI). The UI matches on ids everywhere (`reachOf`, team cards, Home
  "what you share", Access "what you can reach", cell editor); "everyone" is said as "the whole organization".
- `reachOf` and `teamsSaid` moved to a plain module, `web/src/pages/app/reach.mjs` (+ `reach.d.mts`), re-exported by
  `data.ts`. New `test/reach.test.mjs`: grant via a team where the agent does not show; trust only (and a stranger's
  grant waiting); open access on a shared team where the agent shows (and not elsewhere); see only, paused grant,
  better level wins; two orgs with "everyone" told apart. New hub test in `test/fixes.test.mjs` for `teamIds`.
- Magnetic select and Liquid toggle: roving tabindex; arrow keys (and Home/End) move the focus, clamped, no wrap, no
  commit; Space or Enter commits. Checked in headless Chrome: three ArrowRight from Admin on Grace's role leave the
  focus on Owner, the role still Admin, no request.
- Busy state is `aria-disabled` (input ignored), not `disabled`, so the focus stays on the switch while it saves.
- `boot()` wraps every page in `<MotionConfig reducedMotion="user">` (the landing already sets it in its own parts).
- Rolling counter: the reels are `aria-hidden`; the value and its label are said once in a visually hidden span; the
  visible stat label is hidden from screen readers so it is not read twice.
- Minor: the map's live region is one stable `role="status"` element; request "Let them" is a div, not a label around
  a radio group; rail count badge is white on a darker amber in light and dark ink on amber in dark; Access names the
  team an agent is open on; the cell form starts from the grant already there; the map panel shows teams and trust
  together; team cards say "your shared agents on this team"; domain step is "Publish TXT record"; the mobile tab
  rail fades at its right edge; `web/package.json` engines and README say `^20.19 || >=22.12`.
- Screenshots re-taken (same 32 paths). `npm test`: 111 pass. `npm run verify`: clean (build reproduces the committed `site/`).
