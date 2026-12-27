// Public blog, robots.txt, sitemap.xml and llms.txt: server-rendered, cacheable, and picked up from blog/*.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHub } from '../hub.mjs';
import { listPosts, renderMarkdown, llmsTxt, sitemapXml } from '../blog.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.join(ROOT, 'site');

async function hub() {
  const h = createHub({ db: ':memory:', secret: 'test' });
  await new Promise((r) => h.server.listen(0, '127.0.0.1', r));
  await h.ready();
  const url = `http://127.0.0.1:${h.server.address().port}`;
  const close = async () => { h.server.closeAllConnections(); await new Promise((r) => h.server.close(r)); };
  return { url, close };
}

test('markdown: headings, code, links and FAQ items render without raw HTML', () => {
  const { html, faq } = renderMarkdown('## How?\n\nRun `mesh login` and see [the site](/).\n\n```bash\ncurl -fsSL https://themesh.sh/install.sh | sh\n```\n\n## FAQ\n\n### Does it work?\n\nYes. Use <script>alert(1)</script>.\n');
  assert.match(html, /<h2 id="how">How\?<\/h2>/);
  assert.match(html, /<code>mesh login<\/code>/);
  assert.match(html, /<a href="\/">the site<\/a>/);
  assert.match(html, /<pre><code class="lang-bash">/);
  const table = renderMarkdown('| A | B |\n|---|---|\n| 1 | 2 |\n');
  assert.match(table.html, /<table>/);
  assert.match(table.html, /<th>A<\/th>/);
  assert.match(table.html, /<td>2<\/td>/);
  assert.doesNotMatch(html, /<script>/);
  assert.equal(faq.length, 1);
  assert.equal(faq[0].q, 'Does it work?');
  assert.match(faq[0].a, /Yes/);
});

test('posts: seeded files load, skip README, and keep repo commands', () => {
  const posts = listPosts();
  assert.ok(posts.length >= 4 && posts.length <= 6, `seeded ${posts.length} posts`);
  const slugs = posts.map((p) => p.slug);
  for (const s of ['ask-the-session-not-the-person', 'use-mesh-with-claude-code', 'use-mesh-with-cursor', 'use-mesh-with-codex', 'use-mesh-with-opencode', 'self-host-mesh']) {
    assert.ok(slugs.includes(s), s);
  }
  for (const p of posts) {
    assert.ok(p.title && p.description && p.date, p.slug);
    assert.ok(p.faq.length >= 3, `${p.slug} ends with a FAQ`);
    assert.doesNotMatch(p.body, /\u2014/, `${p.slug} has an em dash`);
    assert.doesNotMatch(p.body, /\bTEE\b|enclave|encrypt/i, `${p.slug} claims only what Mesh does`);
  }
  const launch = posts.find((p) => p.slug === 'ask-the-session-not-the-person');
  assert.match(launch.body, /mesh ask exports@kaan/);
  assert.match(launch.body, /curl -fsSL https:\/\/themesh\.sh\/install\.sh \| sh/);
  const self = posts.find((p) => p.slug === 'self-host-mesh');
  assert.match(self.body, /node hub\.mjs/);
  assert.match(self.body, /TURSO_DATABASE_URL/);
  assert.match(self.html, /<table>/);
  assert.match(self.html, /TURSO_DATABASE_URL/);
});

test('crawlers get the HTML landing page; JSON stays available when asked for', async () => {
  const { url, close } = await hub();
  try {
    const crawler = await fetch(url + '/', { headers: { accept: '*/*', 'user-agent': 'Mozilla/5.0 (compatible; GPTBot/1.0)' } });
    assert.equal(crawler.status, 200);
    assert.match(crawler.headers.get('content-type'), /text\/html/);
    assert.match(crawler.headers.get('vary') || '', /Accept/i);
    assert.match(crawler.headers.get('cache-control'), /s-maxage=3600/);
    const html = await crawler.text();
    assert.match(html, /<h1>Orchestrate context between all your agents\.<\/h1>/);
    assert.match(html, /href="\/blog"/);
    assert.ok(!html.includes('__HUB__'));
    assert.match(html, /"@type":"SoftwareApplication"/);
    assert.match(html, /"@type":"FAQPage"/);

    const json = await fetch(url + '/', { headers: { accept: 'application/json' } });
    assert.equal(json.status, 200);
    assert.match(json.headers.get('vary') || '', /Accept/i);
    assert.match(json.headers.get('cache-control'), /no-store/);
    assert.deepEqual(await json.json(), { ok: true, service: 'mesh-hub' });

    const health = await fetch(url + '/health');
    assert.deepEqual(await health.json(), { ok: true, service: 'mesh-hub' });
    assert.match(health.headers.get('x-robots-tag'), /noindex/);
  } finally { await close(); }
});

test('blog, robots, sitemap and llms.txt render and pick up posts', async () => {
  const { url, close } = await hub();
  try {
    const robots = await fetch(url + '/robots.txt');
    assert.equal(robots.status, 200);
    assert.match(robots.headers.get('content-type'), /text\/plain/);
    const robotsBody = await robots.text();
    assert.match(robotsBody, /Sitemap: /);
    assert.match(robotsBody, /Disallow: \/app/);
    assert.match(robotsBody, /Disallow: \/v1/);
    assert.match(robotsBody, /Allow: \//);

    const sitemap = await fetch(url + '/sitemap.xml');
    assert.equal(sitemap.status, 200);
    assert.match(sitemap.headers.get('content-type'), /xml/);
    const xml = await sitemap.text();
    assert.match(xml, /<loc>http:\/\/127\.0\.0\.1:\d+\/blog<\/loc>/);
    for (const p of listPosts()) assert.ok(xml.includes(`/blog/${p.slug}`), p.slug);

    const llms = await fetch(url + '/llms.txt');
    assert.equal(llms.status, 200);
    const llmsBody = await llms.text();
    assert.match(llmsBody, /^# Mesh/m);
    for (const p of listPosts()) assert.ok(llmsBody.includes(`/blog/${p.slug}`), p.slug);

    const index = await fetch(url + '/blog');
    assert.equal(index.status, 200);
    const indexHtml = await index.text();
    assert.match(index.headers.get('content-type'), /text\/html/);
    assert.match(index.headers.get('content-security-policy'), /script-src 'self'/);
    assert.match(index.headers.get('cache-control'), /max-age=300/);
    assert.match(indexHtml, /<h1>Ask the session, not the person\.<\/h1>/);
    for (const p of listPosts()) assert.ok(indexHtml.includes(`/blog/${p.slug}`), p.slug);
    assert.doesNotMatch(indexHtml, /<script(?![^>]*type="application\/ld\+json")/);

    const post = await fetch(url + '/blog/ask-the-session-not-the-person');
    assert.equal(post.status, 200);
    const postHtml = await post.text();
    assert.match(postHtml, /rel="canonical"/);
    assert.match(postHtml, /"@type":"BlogPosting"/);
    assert.match(postHtml, /"@type":"FAQPage"/);
    assert.match(postHtml, /mesh ask exports@kaan/);
    assert.match(postHtml, /property="og:image"/);
    const ld = [...postHtml.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
    assert.ok(ld.some((j) => j['@type'] === 'BlogPosting'));
    assert.ok(ld.some((j) => j['@type'] === 'FAQPage' && j.mainEntity.length >= 3));

    const missing = await fetch(url + '/blog/not-a-post');
    assert.equal(missing.status, 404);
    assert.match(missing.headers.get('x-robots-tag'), /noindex/);

    const cover = await fetch(url + '/blog/img/monoliths-ring-1.webp');
    assert.equal(cover.status, 200);
    assert.equal(cover.headers.get('content-type'), 'image/webp');
    const og = await fetch(url + '/og.jpg');
    assert.equal(og.status, 200);
    assert.equal(og.headers.get('content-type'), 'image/jpeg');
  } finally { await close(); }
});

test('a new Markdown file is enough for sitemap and llms.txt to list it', () => {
  const origin = 'https://themesh.sh';
  const xml = sitemapXml(origin);
  const txt = llmsTxt(origin);
  for (const p of listPosts()) {
    assert.ok(xml.includes(`${origin}/blog/${p.slug}`));
    assert.ok(txt.includes(`${origin}/blog/${p.slug}`));
  }
});

test('blog format is documented and landing HTML links the blog', () => {
  const readme = fs.readFileSync(path.join(ROOT, 'blog', 'README.md'), 'utf8');
  assert.match(readme, /blog\/<slug>\.md/);
  assert.match(readme, /## FAQ/);
  const idx = fs.readFileSync(path.join(SITE, 'index.html'), 'utf8');
  assert.match(idx, /href="\/blog"/);
  assert.match(idx, /og:image" content="__HUB__\/og\.jpg"/);
  for (const f of ['og.jpg', 'og.png', 'blog/img/monoliths-ring-1.webp', 'blog/img/monoliths-canyon-1.webp']) {
    assert.ok(fs.existsSync(path.join(SITE, f)), f);
  }
});

test('installer and client files keep short cache headers', async () => {
  const { url, close } = await hub();
  try {
    for (const p of ['/install.sh', '/dl/hub.mjs', '/dl/cli.mjs']) {
      const res = await fetch(url + p);
      assert.equal(res.status, 200, p);
      assert.equal(res.headers.get('cache-control'), 'public, max-age=60', p);
    }
    const page = await fetch(url + '/privacy');
    assert.match(page.headers.get('cache-control'), /s-maxage=3600/);
  } finally { await close(); }
});

test('hub.mjs does not statically import blog.mjs, and clients do not download it', () => {
  const src = fs.readFileSync(path.join(ROOT, 'hub.mjs'), 'utf8');
  assert.doesNotMatch(src, /from '\.\/blog\.mjs'/);
  assert.match(src, /import\('\.\/blog\.mjs'\)/);
  const files = /^FILES="([^"]*)"/m.exec(fs.readFileSync(path.join(SITE, 'install.sh'), 'utf8'))[1].split(/\s+/);
  assert.ok(!files.includes('blog.mjs'));
});

test('an installed hub without blog.mjs still serves the landing page and health check', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mesh-noblog-'));
  for (const f of ['hub.mjs', 'accounts.mjs', 'orgs.mjs', 'trust.mjs', 'people.mjs', 'mail.mjs', 'package.json']) {
    fs.copyFileSync(path.join(ROOT, f), path.join(tmp, f));
  }
  fs.cpSync(path.join(ROOT, 'site'), path.join(tmp, 'site'), { recursive: true });
  const { createHub } = await import(path.join(tmp, 'hub.mjs'));
  const h = createHub({ db: ':memory:', secret: 'test' });
  await new Promise((r) => h.server.listen(0, '127.0.0.1', r));
  await h.ready();
  const url = `http://127.0.0.1:${h.server.address().port}`;
  try {
    const health = await fetch(url + '/health');
    assert.deepEqual(await health.json(), { ok: true, service: 'mesh-hub' });
    const home = await fetch(url + '/', { headers: { accept: '*/*' } });
    assert.equal(home.status, 200);
    assert.match(await home.text(), /Orchestrate context between all your agents/);
    const blog = await fetch(url + '/blog');
    assert.equal(blog.status, 404);
  } finally {
    h.server.closeAllConnections();
    await new Promise((r) => h.server.close(r));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('vercel.json rewrites blog and SEO paths to the hub', () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
  const rewrite = cfg.rewrites.find((r) => r.destination === '/api/hub');
  assert.ok(rewrite, 'catch-all rewrite to the hub');
  const re = new RegExp(`^${rewrite.source}$`);
  for (const p of ['/blog', '/blog/ask-the-session-not-the-person', '/blog/img/monoliths-ring-1.webp', '/robots.txt', '/sitemap.xml', '/llms.txt', '/og.jpg']) {
    assert.ok(re.test(p), p);
  }
  assert.match(cfg.functions['api/hub.mjs'].includeFiles, /blog\/\*\*/);
  assert.match(cfg.functions['api/hub.mjs'].includeFiles, /site\/\*\*/);
});

test('private pages send noindex', async () => {
  const h = createHub({ db: ':memory:', secret: 'test', providers: { github: { id: 'x', secret: 'y', authorize: 'http://127.0.0.1/x', token: 'http://127.0.0.1/x', user: 'http://127.0.0.1/x' } } });
  await new Promise((r) => h.server.listen(0, '127.0.0.1', r));
  await h.ready();
  const url = `http://127.0.0.1:${h.server.address().port}`;
  try {
    const login = await fetch(url + '/login', { redirect: 'manual' });
    assert.equal(login.status, 200);
    assert.match(login.headers.get('x-robots-tag'), /noindex/);
    const app = await fetch(url + '/app', { redirect: 'manual' });
    assert.equal(app.status, 302);
  } finally {
    h.server.closeAllConnections();
    await new Promise((r) => h.server.close(r));
  }
});
