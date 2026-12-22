# web: the hub's pages, in React

React 19, TypeScript and Vite, with framer-motion and lucide-react. The build writes straight into `../site/`, and the
built files are committed, so `node hub.mjs`, self-hosting and Vercel need nothing from here at run time.

Pages built from here: `index` (the public landing page, also served for `/join`), `login` (sign in), `device`
(connect a terminal) and `app` (the dashboard, also served for `/invite/<id>`). A new page: add `<name>.html` here, an
entry in `src/pages/`, and the name to `PAGES` in `vite.config.ts`.

The landing page is prerendered: after `vite build`, `scripts/prerender.mjs` renders `src/pages/landing/Landing.tsx`
to static HTML (with the animated parts already loaded, and no streamed Suspense scripts) and writes it, with the
canonical/Open Graph tags, into `site/index.html`; the browser then hydrates it. The hub's address stays as the
`__HUB__` placeholder (install line, canonical, og tags, `<meta name="mesh-hub">`), which the hub fills when it serves
the page; the script reads the same meta, so the hydrated text matches. The landing entry imports nothing from `ui/`
or `lib/` as JavaScript (only their CSS, by `@import`), so it loads React and its own chunk; framer-motion comes in
with the Kaan story and the question stack, after first paint.

## Work on it

```bash
cd web
npm install
npm run dev        # http://localhost:5173/ (landing), /login.html and /device.html
```

The dev server sends `/v1`, `/auth`, `/fonts` and `/app` to a hub, by default the dev hub on http://localhost:8790
(`MESH_HUB=http://... npm run dev` for another). Pages served by the dev server are on another origin than the hub,
so for the signed-in flows (device) it is simpler to build and use the hub itself: it reads `site/` from disk, so a
rebuild shows on the next reload.

## Build

```bash
npm run build      # type-checks, writes ../site/{index,login,device,app}.html and ../site/assets/*, prerenders index
```

The build only clears `site/assets/` (every file there is a hashed file it wrote) and overwrites its own pages; the rest
of `site/` is left alone. Commit `site/` together with the source change.

To check that the committed `site/` is exactly what the source builds (run before committing, and in review):

```bash
npm run verify     # npm ci && npm run build && git diff --exit-code -- ../site, and no untracked files in ../site
```

Node `^20.19 || >=22.12` (`engines`, what Vite 8 needs); the hub itself needs Node 22.13.

Rules the pages keep, which the hub and `test/ui.test.mjs` rely on:

- No inline scripts: the hub serves these pages with `script-src 'self'`. Data the hub writes into a page goes in a
  `<script type="application/json">` block (sign in reads `#mesh-providers`, which the hub fills from `__PROVIDERS__`).
- Fonts come from the hub's `/fonts/` (Geist variable, Fragment Mono), nothing from the network.
- No em dash anywhere, in code or copy.
- Never `dangerouslySetInnerHTML` with data.

## Layout

- `src/ui/`: the design system. `theme.css` (Bencho's tokens plus Mesh's type, accent, levels and surfaces, light and
  dark), `ui.css`, and `Button`, `Card`, `Orb` (avatar), `Badge` (see / read / ask), `MeshMark`, `Shell` (page frame
  with the toast stack), `MeshField` (the living mesh backdrop).
- `src/blocks/`: blocks from Bencho's free set (MIT, `LICENSE-bencho`, notes in `THIRD_PARTY.md`), adapted:
  One-time code, Slide to confirm, Toast stack, Rolling counter, Liquid toggle (three stops), Magnetic select,
  Step player, plus `tokens.css` and `sounds/`.
- `src/lib/`: `api.ts` (POST to `/v1`, 401 goes to sign in), `sound.ts` (sounds, off unless
  `localStorage["mesh:sounds"] = "on"`), `boot.tsx`.
- `src/pages/`: one entry per page. The dashboard lives in `src/pages/app/`: `data.ts` (every API read, and who reaches
  which agent, worked out the hub's way), `App.tsx` (frame, sections, polling), one file per section, `MeshMap.tsx`.
