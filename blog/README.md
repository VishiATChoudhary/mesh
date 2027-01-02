# Mesh blog posts

Public posts live here as Markdown. The hub renders them at `/blog` and `/blog/<slug>`. Adding a post is one committed file: no rebuild step.

## Add a post

1. Create `blog/<slug>.md`. The slug is the filename without `.md`: lowercase letters, digits and hyphens (`use-mesh-with-claude-code.md`).
2. Start the file with frontmatter, then the article.
3. Commit the file. After deploy, `/blog`, `/sitemap.xml` and `/llms.txt` pick it up.

Do not name a post `README.md`. That file is this note, not a post.

## Frontmatter

```
---
title: How do I use Mesh with Claude Code?
description: One or two sentences that answer the page. Used in search snippets, the blog index, Open Graph and llms.txt.
date: 2026-12-27
updated: 2026-12-27
cover: /blog/img/monoliths-ring-1.webp
coverAlt: A monochrome hall of stone monoliths
---
```

| Field | Required | Notes |
|---|---|---|
| `title` | yes | Page heading and `<title>` |
| `description` | yes | Meta description. Answer the question up front. |
| `date` | yes | `YYYY-MM-DD`. Newest date sorts first on `/blog`. |
| `updated` | no | Defaults to `date`. Used in the sitemap and JSON-LD. |
| `cover` | no | Path on this hub. Defaults to `/og.jpg`. Put new art in `site/blog/img/`. |
| `coverAlt` | no | Alt text for the cover. |

## Body

Write Markdown the renderer understands:

- `#` is not needed: the title comes from frontmatter. Use `##` and `###` for sections.
- Question-style `##` headings help search and answer engines.
- Open with a short answer, then the steps.
- Fenced code blocks for commands. Copy real commands from the repo (`README.md`, `cli.mjs`, `site/install.sh`).
- Lists, links, bold, italic, inline code, blockquotes, and pipe tables.
- End with `## FAQ` and `### Question?` items. Those become FAQPage JSON-LD.

Keep claims to what the repo supports. No invented benchmarks, latency numbers, user counts, testimonials or encryption claims. No em dash.

## Covers

Approved monochrome monolith art is already compressed in `site/blog/img/`:

- `/blog/img/monoliths-ring-1.webp`
- `/blog/img/monoliths-ring-2.webp`
- `/blog/img/monoliths-canyon-1.webp`
- `/blog/img/monoliths-canyon-2.webp`

The branded social cover is `/og.jpg` (also `/og.png`).
