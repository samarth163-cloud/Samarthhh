---
title: How I Built My Dynamic Blog Studio
slug: how-i-built-my-dynamic-blog-studio
type: devlog
status: draft
date: December 30, 2026
readingTime: 4 min read
icon: 🚀
tags: [web, supabase, devlog]
coverImage: /assets/blog/default-cover.svg
description: A quick walkthrough of how my Notion-style portfolio blog works with Supabase and a single dynamic viewer.
featured: false
---

## Why a Single Dynamic Viewer?

Instead of generating a separate HTML file for every article, every post lives inside **Supabase PostgreSQL** (`portfolio_data.data.blog[]`) and renders dynamically inside `/blog/view.html`.

> Tip: You can import `.md` files like this one straight into **Admin → Blog Studio → Import .md**!

## Core Features

- **Slash Commands (`/`)** for headings, callouts, code blocks, tables, and embeds
- **Instant Supabase Storage Uploads** via paste (`Ctrl+V`) or drag-and-drop
- **Post Types:** `article`, `tutorial`, `devlog`, `project-log`, and `notes`
- **Clean Default Cover** SVG when no custom banner is attached

## Quick Example

```javascript
const livePosts = data.blog.filter((post) => post.status === "published");
console.log(`Published articles: ${livePosts.length}`);
```

---

Thanks for reading! Check out more projects on [GitHub](https://github.com/samarth163-cloud).
