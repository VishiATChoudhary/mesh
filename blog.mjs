// Public blog and search/AI discovery files. Posts are Markdown in blog/*.md; the hub renders them
// to HTML on request so a new post is one committed file. No database, no extra packages.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BLOG_DIR = path.join(HERE, 'blog');
const IMG_DIR = path.join(HERE, 'site', 'blog', 'img');
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const IMG = /^[A-Za-z0-9._-]+\.(?:webp|jpg|jpeg|png|svg)$/;
const CACHE = 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400';
const PAGE_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data:; base-uri 'self'; object-src 'none'; frame-ancestors 'none'";
const MARK = '<svg width="26" height="17.4" viewBox="0 0 93.71 62.8" aria-hidden="true"><g fill="currentColor"><circle cx="18.28" cy="2.83" r="2.83"/><circle cx="32.57" cy="2.83" r="2.83"/><circle cx="46.86" cy="2.83" r="2.83"/><circle cx="61.14" cy="2.83" r="2.83"/><circle cx="75.43" cy="2.83" r="2.83"/><circle cx="4" cy="17.11" r="2.83"/><circle cx="18.28" cy="17.11" r="4"/><circle cx="32.57" cy="17.11" r="4.87"/><circle cx="46.86" cy="17.11" r="6.86"/><circle cx="61.14" cy="17.11" r="4.87"/><circle cx="75.43" cy="17.11" r="4"/><circle cx="89.71" cy="17.11" r="2.83"/><circle cx="4" cy="31.4" r="4"/><circle cx="18.28" cy="31.4" r="4"/><circle cx="32.57" cy="31.4" r="5.61"/><circle cx="46.86" cy="31.4" r="6.86"/><circle cx="61.14" cy="31.4" r="5.61"/><circle cx="75.43" cy="31.4" r="4"/><circle cx="89.71" cy="31.4" r="4"/><circle cx="4" cy="45.68" r="2.83"/><circle cx="18.28" cy="45.68" r="4"/><circle cx="32.57" cy="45.68" r="4.87"/><circle cx="46.86" cy="45.68" r="6.86"/><circle cx="61.14" cy="45.68" r="4.87"/><circle cx="75.43" cy="45.68" r="4"/><circle cx="89.71" cy="45.68" r="2.83"/><circle cx="18.28" cy="59.97" r="2.83"/><circle cx="32.57" cy="59.97" r="2.83"/><circle cx="46.86" cy="59.97" r="2.83"/><circle cx="61.14" cy="59.97" r="2.83"/><circle cx="75.43" cy="59.97" r="2.83"/></g></svg>';

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const jsonLd = (v) => JSON.stringify(v).replace(/</g, '\\u003c');
const abs = (origin, p) => (p.startsWith('http') ? p : `${origin}${p.startsWith('/') ? p : `/${p}`}`);

function safeHref(href) {
  const h = String(href || '').trim();
  if (/^(https?:\/\/|\/|#|mailto:)/i.test(h) && !/[\s<>"]/.test(h)) return h;
  return '';
}

function inline(src) {
  const codes = [];
  let s = String(src).replace(/`([^`]+)`/g, (_, c) => {
    codes.push(`<code>${esc(c)}</code>`);
    return `\0${codes.length - 1}\0`;
  });
  s = esc(s);
  s = s.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_, alt, href) => {
    const h = safeHref(href);
    return h ? `<img src="${esc(h)}" alt="${alt}">` : alt;
  });
  s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, text, href) => {
    const h = safeHref(href);
    return h ? `<a href="${esc(h)}">${text}</a>` : text;
  });
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>');
  return s.replace(/\0(\d+)\0/g, (_, i) => codes[Number(i)]);
}

function parseFrontmatter(raw) {
  const text = String(raw).replace(/^\uFEFF/, '');
  if (!text.startsWith('---\n') && !text.startsWith('---\r\n')) return { meta: {}, body: text };
  const end = text.indexOf('\n---', 4);
  if (end < 0) return { meta: {}, body: text };
  const meta = {};
  for (const line of text.slice(4, end).split(/\r?\n/)) {
    const m = /^([A-Za-z][A-Za-z0-9_]*)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    meta[m[1]] = v;
  }
  return { meta, body: text.slice(end + 4).replace(/^\r?\n/, '') };
}

export function renderMarkdown(md) {
  const lines = String(md).replace(/\r\n/g, '\n').split('\n');
  const out = [];
  const faq = [];
  let i = 0, inFaq = false, faqQ = null, faqA = [];
  const flushFaq = () => {
    if (faqQ && faqA.length) faq.push({ q: faqQ, a: faqA.join(' ').trim() });
    faqQ = null; faqA = [];
  };
  const takeList = (ordered) => {
    const items = [];
    const re = ordered ? /^\d+\.\s+(.*)$/ : /^[-*]\s+(.*)$/;
    while (i < lines.length) {
      const m = re.exec(lines[i]);
      if (!m) break;
      items.push(`<li>${inline(m[1])}</li>`);
      i++;
    }
    out.push(ordered ? `<ol>${items.join('')}</ol>` : `<ul>${items.join('')}</ul>`);
  };
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    if (/^```/.test(line)) {
      const lang = line.slice(3).trim();
      i++;
      const buf = [];
      while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
      if (i < lines.length) i++;
      out.push(`<pre><code${lang ? ` class="lang-${esc(lang)}"` : ''}>${esc(buf.join('\n'))}</code></pre>`);
      continue;
    }
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    if (h) {
      const level = h[1].length, title = h[2].trim();
      if (level === 2 && /^(faq|frequently asked questions)\b/i.test(title)) { flushFaq(); inFaq = true; }
      else if (level === 2) { flushFaq(); inFaq = false; }
      if (inFaq && level === 3) { flushFaq(); faqQ = title.replace(/\?+$/, '?'); }
      const id = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      out.push(`<h${level} id="${esc(id)}">${inline(title)}</h${level}>`);
      i++;
      continue;
    }
    if (/^---+$/.test(line.trim())) { out.push('<hr>'); i++; continue; }
    if (/^>\s?/.test(line)) {
      const buf = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^>\s?/, ''));
      out.push(`<blockquote><p>${inline(buf.join(' '))}</p></blockquote>`);
      continue;
    }
    if (/^[-*]\s+/.test(line)) { takeList(false); continue; }
    if (/^\d+\.\s+/.test(line)) { takeList(true); continue; }
    if (/^\|/.test(line)) {
      const rows = [];
      while (i < lines.length && /^\|/.test(lines[i])) rows.push(lines[i++]);
      const cells = (row) => row.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const body = rows.filter((r) => !/^\|?\s*:?-{3,}/.test(r.replace(/\|/g, '|')));
      const parsed = body.map(cells);
      if (parsed.length) {
        const head = parsed[0], rest = parsed.slice(1);
        out.push(`<div class="table-wrap"><table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rest.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      }
      continue;
    }
    const buf = [line];
    i++;
    while (i < lines.length && lines[i].trim() && !/^(#{1,3}\s+|```|[-*]\s+|\d+\.\s+|>|---+$|\|)/.test(lines[i])) buf.push(lines[i++]);
    const para = buf.join(' ');
    if (inFaq && faqQ) faqA.push(para.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[*`]/g, ''));
    out.push(`<p>${inline(para)}</p>`);
  }
  flushFaq();
  return { html: out.join('\n'), faq };
}

function readPostFile(file) {
  const slug = path.basename(file, '.md');
  if (!SLUG.test(slug) || slug === 'readme') return null;
  const raw = fs.readFileSync(path.join(BLOG_DIR, file), 'utf8');
  const { meta, body } = parseFrontmatter(raw);
  const rendered = renderMarkdown(body);
  const title = meta.title || slug;
  const description = meta.description || '';
  const date = meta.date || '';
  const updated = meta.updated || date;
  const cover = meta.cover || '/og.jpg';
  const coverAlt = meta.coverAlt || title;
  return { slug, title, description, date, updated, cover, coverAlt, body, html: rendered.html, faq: rendered.faq };
}

export function listPosts() {
  let files = [];
  try { files = fs.readdirSync(BLOG_DIR); } catch { return []; }
  return files.filter((f) => f.endsWith('.md') && f.toLowerCase() !== 'readme.md')
    .map(readPostFile).filter(Boolean)
    .sort((a, b) => String(b.date).localeCompare(String(a.date)) || a.slug.localeCompare(b.slug));
}

export function getPost(slug) {
  if (!SLUG.test(slug) || slug === 'readme') return null;
  try { return readPostFile(`${slug}.md`); } catch { return null; }
}

const CSS = `@font-face{font-family:Geist;src:url(/fonts/geist-var.woff2)format("woff2");font-weight:100 900;font-display:swap}@font-face{font-family:Fragment Mono;src:url(/fonts/fragment-mono.woff2)format("woff2");font-weight:400;font-display:swap}
:root{--bg:#0d0d0d;--tx:#ededeb;--tx2:#b4b4b0;--mut:#8a8a86;--dim:#5a5a57;--line:#242423;--line2:#2e2e2c;--s1:#151514;--sans:Geist,ui-sans-serif,system-ui,sans-serif;--mono:"Fragment Mono",ui-monospace,Menlo,monospace}
*{box-sizing:border-box;margin:0;padding:0}html{background:var(--bg);color:var(--tx);-webkit-font-smoothing:antialiased}body{font:16px/1.6 var(--sans)}
a{color:inherit;text-decoration:none}img{max-width:100%;height:auto;display:block}
.nav{display:flex;align-items:center;justify-content:space-between;height:60px;padding:0 24px;border-bottom:1px solid var(--line)}
.brand{display:flex;align-items:center;gap:10px;font-weight:600;font-size:15px}
.nav-r{display:flex;align-items:center;gap:28px;font:12px/1 var(--mono);text-transform:uppercase;letter-spacing:.04em;color:var(--tx2)}
.nav-r a:hover{color:var(--tx)}.btn-box{background:var(--tx);color:#0d0d0d;padding:10px 14px}
.wrap{max-width:760px;margin:0 auto;padding:72px 24px 120px}
.kicker{font:12px/1 var(--mono);color:var(--dim);text-transform:uppercase;letter-spacing:.05em}
h1{font-weight:300;font-size:clamp(34px,5vw,52px);letter-spacing:-.03em;line-height:1.08;margin-top:14px}
.lede{color:var(--tx2);font-size:18px;margin-top:22px}
.cover{margin:36px 0 8px;border:1px solid var(--line);border-radius:10px;overflow:hidden;background:#111}
.meta{font:12px var(--mono);color:var(--dim);margin-top:18px}
article h2{font-weight:400;font-size:26px;letter-spacing:-.02em;margin-top:52px;padding-top:24px;border-top:1px solid var(--line)}
article h3{font-weight:500;font-size:18px;margin-top:28px}
article p,article ul,article ol,article blockquote{color:var(--tx2);margin-top:14px}
article ul,article ol{padding-left:22px}article li{margin-top:8px}article li strong,article p strong{color:var(--tx);font-weight:500}
article a{text-decoration:underline;text-underline-offset:3px;text-decoration-color:#4a4a47}article a:hover{text-decoration-color:var(--tx)}
article code{font:14px var(--mono);color:var(--tx);background:#1a1a19;padding:1px 5px;border-radius:3px}
article pre{margin-top:16px;border:1px solid var(--line2);background:#0f0f0f;border-radius:8px;padding:14px 16px;overflow:auto}
article pre code{background:0;padding:0;font:13px/1.65 var(--mono);color:var(--tx2)}
article blockquote{border-left:2px solid var(--line2);padding-left:16px;color:var(--mut)}
article hr{border:0;border-top:1px solid var(--line);margin:40px 0}
.table-wrap{overflow-x:auto;max-width:100%;margin-top:16px}
article table{width:100%;border-collapse:collapse;font-size:14px}
article th,article td{border:1px solid var(--line);padding:8px 10px;text-align:left;vertical-align:top;color:var(--tx2);word-break:break-word}
article th{color:var(--tx);font-weight:500;background:var(--s1)}
.cards{display:grid;gap:18px;margin-top:40px}
.card{border:1px solid var(--line);background:var(--s1);border-radius:10px;overflow:hidden;display:grid;grid-template-columns:220px 1fr}
.card img{width:100%;height:100%;object-fit:cover;min-height:140px}
.card .txt{padding:20px 22px}.card h2{font-size:22px;font-weight:400;letter-spacing:-.02em;margin:8px 0 0;border:0;padding:0}
.card p{color:var(--mut);margin-top:10px;font-size:15px}
.card:hover{border-color:#3a3a38}
footer{border-top:1px solid var(--line);padding:28px 24px;font:12px var(--mono);color:var(--dim);display:flex;gap:20px;justify-content:center;flex-wrap:wrap}
footer a{color:var(--mut)}
@media (width<=720px){.card{grid-template-columns:1fr}.nav-r{gap:16px}.wrap{padding-top:48px}}`;

function layout({ origin, title, description, canonical, image, imageAlt, type, json, body, robots = 'index,follow' }) {
  const img = abs(origin, image || '/og.jpg');
  const ld = (Array.isArray(json) ? json : [json]).filter(Boolean).map((j) => `<script type="application/ld+json">${jsonLd(j)}</script>`).join('');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="robots" content="${esc(robots)}">
<meta name="color-scheme" content="dark">
<meta name="theme-color" content="#0d0d0d">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="canonical" href="${esc(canonical)}">
<link rel="alternate" type="text/plain" href="${esc(origin)}/llms.txt" title="llms.txt">
<meta property="og:type" content="${esc(type || 'website')}">
<meta property="og:site_name" content="Mesh">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(canonical)}">
<meta property="og:image" content="${esc(img)}">
<meta property="og:image:alt" content="${esc(imageAlt || title)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${esc(img)}">
<meta name="twitter:image:alt" content="${esc(imageAlt || title)}">
${ld}
<style>${CSS}</style>
</head>
<body>
<header class="nav">
  <a class="brand" href="/">${MARK}The Mesh</a>
  <nav class="nav-r" aria-label="Main"><a href="/blog">Blog</a><a href="/login">Sign in</a><a class="btn-box" href="/login">Sign up</a></nav>
</header>
${body}
<footer><a href="/">Home</a><a href="/blog">Blog</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="https://github.com/VishiATChoudhary/mesh">GitHub</a></footer>
</body>
</html>`;
}

function send(req, res, code, type, body, extra = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
  res.writeHead(code, { 'content-type': type, 'cache-control': CACHE, 'x-content-type-options': 'nosniff', ...extra });
  res.end(req.method === 'HEAD' ? undefined : buf);
}

function htmlPage(req, res, code, html, extra = {}) {
  send(req, res, code, 'text/html; charset=utf-8', html, {
    'x-frame-options': 'DENY', 'referrer-policy': 'same-origin', 'content-security-policy': PAGE_CSP, ...extra,
  });
}

export function robotsTxt(origin) {
  return `User-agent: *
Allow: /
Disallow: /app
Disallow: /login
Disallow: /device
Disallow: /invite
Disallow: /v1
Disallow: /auth
Disallow: /mcp
Disallow: /dl
Disallow: /health
Disallow: /join

User-agent: GPTBot
Allow: /

User-agent: ChatGPT-User
Allow: /

User-agent: ClaudeBot
Allow: /

User-agent: anthropic-ai
Allow: /

User-agent: PerplexityBot
Allow: /

User-agent: Google-Extended
Allow: /

User-agent: Applebot-Extended
Allow: /

Sitemap: ${origin}/sitemap.xml
`;
}

export function sitemapXml(origin) {
  const posts = listPosts();
  const urls = [
    { loc: `${origin}/`, lastmod: posts[0]?.updated || posts[0]?.date },
    { loc: `${origin}/blog`, lastmod: posts[0]?.updated || posts[0]?.date },
    { loc: `${origin}/privacy` },
    { loc: `${origin}/terms` },
    ...posts.map((p) => ({ loc: `${origin}/blog/${p.slug}`, lastmod: p.updated || p.date })),
  ];
  const body = urls.map((u) => `  <url><loc>${esc(u.loc)}</loc>${u.lastmod ? `<lastmod>${esc(u.lastmod)}</lastmod>` : ''}</url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}

export function llmsTxt(origin) {
  const posts = listPosts();
  const lines = [
    '# Mesh',
    '',
    '> Mesh lets coding agents ask a read-only copy of a teammate\'s session for context, without interrupting the live session. Open source, MIT. Works with Claude Code, Codex, Cursor, OpenCode, Antigravity and Grok Bot.',
    '',
    'Mesh is a hub, a background worker and a skill. A teammate\'s agent asks a question; a read-only copy of the shared session answers. The live session is never typed into and its transcript is only read.',
    '',
    '## Product',
    '',
    `- [Mesh](${origin}/): product home, install line and FAQ`,
    `- [Blog](${origin}/blog): guides and notes`,
    `- [Install](${origin}/install.sh): installer script for this hub`,
    `- [Privacy](${origin}/privacy): what the hub keeps`,
    `- [Terms](${origin}/terms): terms of using the hub`,
    `- [Source](https://github.com/VishiATChoudhary/mesh): MIT licensed repository`,
    '',
    '## Blog',
    '',
    ...posts.map((p) => `- [${p.title}](${origin}/blog/${p.slug}): ${p.description}`),
    '',
    '## Optional',
    '',
    `- [Sitemap](${origin}/sitemap.xml)`,
    '',
  ];
  return lines.join('\n');
}

function indexHtml(origin) {
  const posts = listPosts();
  const cards = posts.map((p) => `<a class="card" href="/blog/${esc(p.slug)}"><img src="${esc(p.cover)}" alt="${esc(p.coverAlt)}"><div class="txt"><div class="kicker">${esc(p.date)}</div><h2>${esc(p.title)}</h2><p>${esc(p.description)}</p></div></a>`).join('\n');
  const description = 'Guides for Mesh: share a coding session, ask a teammate\'s agent, and run your own hub.';
  return layout({
    origin,
    title: 'Blog · Mesh',
    description,
    canonical: `${origin}/blog`,
    image: '/og.jpg',
    imageAlt: 'Ask the session, not the person.',
    json: {
      '@context': 'https://schema.org',
      '@type': 'Blog',
      name: 'Mesh blog',
      url: `${origin}/blog`,
      description,
      publisher: { '@type': 'Organization', name: 'Mesh', url: origin },
      blogPost: posts.map((p) => ({ '@type': 'BlogPosting', headline: p.title, url: `${origin}/blog/${p.slug}`, datePublished: p.date })),
    },
    body: `<main class="wrap"><p class="kicker">Blog</p><h1>Ask the session, not the person.</h1><p class="lede">${esc(description)}</p><div class="cards">${cards || '<p class="lede">No posts yet.</p>'}</div></main>`,
  });
}

function postHtml(origin, post) {
  const url = `${origin}/blog/${post.slug}`;
  const article = {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: post.title,
    description: post.description,
    datePublished: post.date,
    dateModified: post.updated,
    image: abs(origin, post.cover),
    author: { '@type': 'Organization', name: 'Mesh', url: origin },
    publisher: { '@type': 'Organization', name: 'Mesh', url: origin },
    mainEntityOfPage: url,
    url,
  };
  const faq = post.faq.length ? {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: post.faq.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
  } : null;
  return layout({
    origin,
    title: `${post.title} · Mesh`,
    description: post.description,
    canonical: url,
    image: post.cover,
    imageAlt: post.coverAlt,
    type: 'article',
    json: [article, faq],
    body: `<main class="wrap"><p class="kicker"><a href="/blog">Blog</a></p><h1>${esc(post.title)}</h1><p class="lede">${esc(post.description)}</p><p class="meta">${esc(post.date)}</p><img class="cover" src="${esc(post.cover)}" alt="${esc(post.coverAlt)}"><article>${post.html}</article></main>`,
  });
}

function notFoundHtml(origin) {
  return layout({
    origin,
    title: 'Post not found · Mesh',
    description: 'That Mesh blog post is not on this hub.',
    canonical: `${origin}/blog`,
    robots: 'noindex,follow',
    json: null,
    body: `<main class="wrap"><p class="kicker">Blog</p><h1>Post not found</h1><p class="lede">That post is not on this hub. <a href="/blog">See the blog</a>.</p></main>`,
  });
}

const IMG_TYPES = { '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml' };

// GET/HEAD public discovery and blog routes. Returns true when it handled the request.
export function servePublic(req, res, p, origin) {
  if (p === '/robots.txt') { send(req, res, 200, 'text/plain; charset=utf-8', robotsTxt(origin)); return true; }
  if (p === '/sitemap.xml') { send(req, res, 200, 'application/xml; charset=utf-8', sitemapXml(origin)); return true; }
  if (p === '/llms.txt') { send(req, res, 200, 'text/plain; charset=utf-8', llmsTxt(origin)); return true; }
  if (p === '/blog' || p === '/blog/') { htmlPage(req, res, 200, indexHtml(origin)); return true; }
  const img = /^\/blog\/img\/([^/]+)$/.exec(p);
  if (img && IMG.test(img[1])) {
    try {
      const body = fs.readFileSync(path.join(IMG_DIR, img[1]));
      send(req, res, 200, IMG_TYPES[path.extname(img[1])] || 'application/octet-stream', body, { 'cache-control': 'public, max-age=86400' });
    } catch { return false; }
    return true;
  }
  const post = /^\/blog\/([^/]+)$/.exec(p);
  if (post) {
    const found = getPost(post[1]);
    if (!found) { htmlPage(req, res, 404, notFoundHtml(origin), { 'x-robots-tag': 'noindex, follow', 'cache-control': 'public, max-age=60' }); return true; }
    htmlPage(req, res, 200, postHtml(origin, found));
    return true;
  }
  return false;
}
