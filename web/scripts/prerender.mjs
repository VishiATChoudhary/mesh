// Prerender the landing page: render it to static HTML once at build time and write that into site/index.html, so
// the page reads (and is indexed) without JavaScript, and the first paint is text. The client then hydrates it.
// The hub's own address is left as the __HUB__ placeholder: the hub fills it when it serves the page.
import fs from "node:fs";
import path from "node:path";
import { createServer } from "vite";

const WEB = path.resolve(import.meta.dirname, "..");
const OUT = path.resolve(WEB, "../site/index.html");

const HEAD = `<link rel="canonical" href="__HUB__/">
<meta name="mesh-hub" content="__HUB__">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Mesh">
<meta property="og:title" content="Share context between teammates, securely.">
<meta property="og:description" content="Mesh lets teammates' agents ask your coding session. A read-only copy answers while you keep working.">
<meta property="og:url" content="__HUB__/">
<meta property="og:image" content="__HUB__/og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Mesh: a teammate's agent asks your agent, and a read-only copy answers.">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="Share context between teammates, securely.">
<meta name="twitter:description" content="Mesh lets teammates' agents ask your coding session. A read-only copy answers while you keep working.">
<meta name="twitter:image" content="__HUB__/og.png">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"SoftwareApplication","name":"Mesh","applicationCategory":"DeveloperApplication","operatingSystem":"macOS, Linux","license":"https://opensource.org/licenses/MIT","codeRepository":"https://github.com/VishiATChoudhary/mesh","offers":{"@type":"Offer","price":"0","priceCurrency":"USD"}}</script>`;

const vite = await createServer({ root: WEB, configFile: path.join(WEB, "vite.config.ts"), logLevel: "error", appType: "custom", server: { middlewareMode: true, hmr: false } });
try {
  const { Landing } = await vite.ssrLoadModule("/src/pages/landing/Landing.tsx");
  // the animated parts are React.lazy in the browser; here they are handed in already loaded, so the output is plain
  // HTML in order (no Suspense boundaries streamed in by inline script, which the page's CSP would block)
  const parts = { Flow: (await vite.ssrLoadModule("/src/pages/landing/Flow.tsx")).default, Asks: (await vite.ssrLoadModule("/src/pages/landing/Asks.tsx")).default };
  const React = await import("react");
  const { prerenderToNodeStream } = await import("react-dom/static");
  const { prelude } = await prerenderToNodeStream(React.createElement(Landing, { hub: "__HUB__", parts }), {
    // never split a big boundary out to be streamed in later: everything in order, in one document
    progressiveChunkSize: Number.MAX_SAFE_INTEGER,
  });
  let html = "";
  for await (const chunk of prelude) html += chunk;
  if (/<script|<template/.test(html)) throw new Error("the prerendered landing page has inline script or deferred parts");
  // React writes preload hints for the images it renders at the top of its output; they belong in the head
  const hints = [];
  html = html.replace(/<link rel="preload" as="image"[^>]*>/g, (m) => { hints.push(m); return ""; });
  let page = fs.readFileSync(OUT, "utf8");
  for (const mark of ["<!--mesh:head-->", "<!--mesh:landing-->"]) if (!page.includes(mark)) throw new Error(`site/index.html has no ${mark}`);
  page = page.replace("<!--mesh:head-->", [HEAD, ...hints].join("\n")).replace("<!--mesh:landing-->", html);
  if (page.includes("\u2014")) throw new Error("the landing page has an em dash");
  fs.writeFileSync(OUT, page);
  console.log(`prerendered site/index.html (${(Buffer.byteLength(page) / 1024).toFixed(1)} KB)`);
} finally {
  await vite.close();
}
