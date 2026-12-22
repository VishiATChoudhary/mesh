import fs from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

// The pages are built straight into the hub's site/ folder, next to the files that are not React yet
// (app.css, fonts, logos, og.png, install.sh). So the build must never empty site/: it only clears
// site/assets, where every file is a hashed one it wrote itself, and overwrites the pages it owns.
// The landing page (index) is static HTML with its styles inline; only its script (src/pages/landing.js) is bundled.
const SITE = path.resolve(import.meta.dirname, "../site");
const PAGES = ["index", "login", "device", "app"];

const clearAssets = (): Plugin => ({
  name: "mesh-clear-assets",
  apply: "build",
  buildStart() { fs.rmSync(path.join(SITE, "assets"), { recursive: true, force: true }); },
});

// `npm run dev` serves the pages on :5173 and sends the API, sign-in and fonts to a hub (default the dev hub)
const HUB = process.env.MESH_HUB || "http://localhost:8790";

export default defineConfig({
  plugins: [react(), clearAssets()],
  publicDir: false,
  build: {
    outDir: SITE,
    emptyOutDir: false,
    assetsDir: "assets",
    // no inline JS anywhere: the pages run under script-src 'self'
    modulePreload: { polyfill: false },
    assetsInlineLimit: 0,
    rollupOptions: {
      input: Object.fromEntries(PAGES.map((p) => [p, path.resolve(import.meta.dirname, `${p}.html`)])),
      // React in one long-lived chunk, framer-motion in its own (the landing page loads it only for its animated
      // parts), the rest of node_modules (icons) in a third, the shared Mesh UI in another, each page its own
      output: {
        codeSplitting: {
          groups: [
            { name: "react", test: /node_modules\/(react|react-dom|scheduler)\//, priority: 4 },
            { name: "motion", test: /node_modules\/(framer-motion|motion-dom|motion-utils)\//, priority: 3 },
            { name: "vendor", test: /node_modules/, priority: 2 },
            // lib/prompt stays out: the landing page uses it, and must not pull in the dashboard's styles and React with it
            { name: "ui", test: /\/src\/(ui|lib(?!\/prompt)|blocks\/toast-stack|blocks\/sounds)\//, priority: 1 },
          ],
        },
      },
    },
  },
  server: {
    // "^/app(/|$)" rather than "/app", so /app.html is the page vite serves and not a request to the hub
    proxy: Object.fromEntries(["/v1", "/auth", "/fonts", "/logos", "/favicon.svg", "/og.png", "^/app(/|$)"].map((p) => [p, { target: HUB, changeOrigin: false }])),
  },
});
