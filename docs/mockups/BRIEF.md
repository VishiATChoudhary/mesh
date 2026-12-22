# Mesh homepage mockup brief (shared by all directions)

Owner: "It could look nicer! Show me some mockups of the homepage with different designs. I like monochrome!"
Make ONE self-contained, static, high-fidelity homepage mockup: a single HTML file with inline CSS (and small inline JS only for motion if it helps). No frameworks, no CDNs, no external requests. Strictly monochrome: black, white and greys only (no accent colour; agent logos rendered monochrome via CSS filter or fill). Fonts available locally next to your file: fonts/geist-var.woff2 (Geist variable, 100-900), fonts/fragment-mono.woff2 (mono). Agent logos: logos/*.svg (claude, codex, cursor, antigravity, opencode, copilot). Never use an em dash (U+2014) anywhere.

What Mesh is: teammates' coding agents ask each other's sessions. You share a session once; a read-only, tool-less copy of it answers teammates' agents, secrets are redacted, every answer is logged, and you keep working.

Content (copy can be tightened, keep meaning; owner-fixed lines marked *). Do NOT invent facts: no GitHub URL other than "GitHub" as a link label, no port numbers, no claims beyond the ones below.
- Nav: Mesh logo/wordmark, How it works, Use cases, Privacy, FAQ, GitHub, Sign in, Sign up (button).
- Hero*: "Share context between teammates, securely!" Sub: "Your coding session knows what you built and why. Mesh lets teammates' agents ask it. A read-only copy answers, and you keep working." CTA Sign up + install command `curl -fsSL https://mesh-team.vercel.app/install.sh | sh` with copy affordance.
- The Kaan story*, right after the hero, as the signature visual: steps "You ask Kaan's Mesh" / "Kaan's agent spawns a copy" / "The copy reads up" / "The answer comes back". Bubble "Is Kaan already working on this?". Answer "Yes. Kaan started PDF invoice exports this morning in src/exports. CSV isn't started." Gate "You have access". Cards "Your agent / Codex · invoices" and "Kaan's agent / Claude Code · billing". The answer's return path appears only at the last step (if animated).
- Works with: Claude Code, Codex, Cursor, Antigravity, OpenCode, Copilot (asks only).
- Use cases (short): a teammate picks up your code; you hand work off; someone reviews your PR; two agents, one feature. Example asker name: Nicole.
- Guardrails: only read (a forked copy answers; your live session is untouched), no tools in the copy, secrets redacted before the copy reads, every answer logged, names only by default (grants per person and agent), one switch (`mesh off`).
- Four steps: Sign up (GitHub or Google), install, `mesh login`, share ("share this session on the Mesh").
- Run your own hub (MIT, one Node process, `node hub.mjs`), short FAQ (3-4 questions), final CTA, footer.

Quality bar: a design exploration the owner compares side by side, so commit fully to your direction and make it distinctive, crafted and genuinely beautiful, not generic. Responsive (1440 and 390). Use the frontend-design:frontend-design skill (Skill tool) for direction.
Verify visually with headless Chrome: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --screenshot=OUT.png --window-size=1440,7000 --virtual-time-budget=3000 URL (headless won't go below 500px wide: for mobile, screenshot a temporary wrapper page with a 390px iframe, then delete it). Served at http://localhost:8792/<your-file>. LOOK at the PNGs with Read and iterate until excellent. Save final shots as shots/<letter>-desk.png and shots/<letter>-mob.png next to the brief.
Do not touch any git repo. Do not dispatch subagents. Reply ONLY (under 6 lines): file path, direction in one sentence, screenshot paths.
