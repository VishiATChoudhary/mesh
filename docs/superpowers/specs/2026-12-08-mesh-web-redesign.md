# Mesh web redesign with Bencho blocks

Owner decisions (2026-12-08): the current pages "look super shit"; redesign the landing page, sign in, device and the dashboard with components from bencho.dev. Free Bencho blocks only (MIT, https://github.com/cabralorenzo/bencho). Pages move to React. "Be creative about how to depict this stuff."

## Goals
- A product that feels alive and crafted: Bencho's visual language (tokens.css ink scale, surfaces, Inter, springs, sounds off by default) on every page.
- Depict Mesh's ideas visually, not as lists: people, agents, access levels, questions flowing between sessions, expiring grants, organizations and teams.
- Same behaviour, same API. Nothing about security changes (escaping is React's default; never dangerouslySetInnerHTML with data).

## Non-goals
- No change to hub routes, CLI, daemon or data model.
- No Bencho Pro blocks. No Bencho trademark or site assets, no licensed photos.

## Build
- `web/`: React 19 + TypeScript + Vite, framer-motion, lucide-react; Bencho blocks copied under `web/src/blocks/<name>/` with their MIT notice (`web/src/blocks/LICENSE-bencho`).
- `npm run build` in `web/` writes `site/` pages and `site/assets/*` (hashed). The built output is committed, so `node hub.mjs` and self-hosting stay dependency-free at runtime and Vercel serves the same files.
- Hub keeps server-side placeholders: `__HUB__` (landing, install snippets) and `__PROVIDERS__` (login). Static allow-list serves `/assets/*`. CSP becomes `script-src 'self'` (no inline scripts needed) plus existing rules.
- Visual check: headless Chrome screenshots of every page against the seeded dev hub, light and dark, desktop and mobile.

## Pages and depictions (proposals; the builder may do better)
- Sign in: calm centred card; provider buttons with Bencho press feel; a small live "mesh" of orbs behind.
- Device: One-time code to enter the code from `mesh login`, then the machine card ("Connect <label>, started N s ago") and Slide to confirm.
- Dashboard Home: a living map of your Mesh: your agents in the middle, people who can reach them around, threads coloured by level (see / read / ask), questions travelling as pulses; requests to you as a Toast stack; answers this week as Stacked bars; counts with Rolling counter.
- Access: a people x agents grid (heat-map feel) where each cell is the level, grants with an expiry ring that drains; Liquid toggle for open access per team.
- Organizations and teams: Assignees avatar stacks, Magnetic select for roles, Label input for invites, domain verification as Step player (add, publish TXT, verified).
- Trusted people: mutual trust as two orbs that join when both accept.
- Devices: machine cards, revoke with Slide to confirm.
- Landing: keep the hero copy and the Kaan story; rebuild the flow graphic with motion; Toast stack for an incoming question, Card swap for use cases, Context meter for "your session knows", Rolling counter for stats.
