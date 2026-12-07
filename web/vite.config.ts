import fs from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

// The pages are built straight into the hub's site/ folder, next to the files that are not React yet
// (index.html, app.html, app.css, fonts, logos). So the build must never empty site/: it only clears
// site/assets, where every file is a hashed one it wrote itself, and overwrites the pages it owns.
const SITE = path.resolve(import.meta.dirname, "../site");
const PAGES = ["login", "device"]; // room for "app" and "index" as they move over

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
      // React, framer-motion and the icons in one long-lived chunk, the shared Mesh UI in another, each page its own
      output: {
        codeSplitting: {
          groups: [
            { name: "vendor", test: /node_modules/, priority: 2 },
            { name: "ui", test: /\/src\/(ui|lib|blocks\/toast-stack|blocks\/sounds)\//, priority: 1 },
          ],
        },
      },
    },
  },
  server: {
    proxy: Object.fromEntries(["/v1", "/auth", "/fonts", "/favicon.svg", "/app"].map((p) => [p, { target: HUB, changeOrigin: false }])),
  },
});
