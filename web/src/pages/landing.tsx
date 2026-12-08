import { StrictMode } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { Landing } from "./landing/Landing";
import "./landing/landing.css";

/* The landing page is prerendered at build time (scripts/prerender.mjs), so here it is hydrated, not drawn. It
   imports nothing from the shared ui/ chunk on purpose: that chunk carries framer-motion, which this page loads
   only with its animated parts. The hub writes its own address into <meta name="mesh-hub">; under `npm run dev`
   nothing fills it, so the page's own origin stands in. */
const meta = document.querySelector<HTMLMetaElement>('meta[name="mesh-hub"]')?.content || "__HUB__";
const hub = meta === "__HUB__" ? location.origin : meta;

const root = document.getElementById("root")!;
const page = <StrictMode><Landing hub={hub} /></StrictMode>;
if (root.firstElementChild) hydrateRoot(root, page);
else createRoot(root).render(page);
