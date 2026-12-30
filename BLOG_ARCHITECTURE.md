# BLOG_ARCHITECTURE.md — Complete Blog & Notion Studio CMS Architecture

> **Single-Viewer Dynamic Architecture:** Har naye blog post ke liye alag HTML file **nahi** banayi jaati. Saare articles Supabase PostgreSQL (`public.portfolio_data` → `data.blog[]`) me store hote hain aur ek hi dynamic viewer ([blog/view.html](blog/view.html)) se render hote hain.

---

## 1. End-to-End Data Flow Diagram

```text
[Admin Panel: /admin/ → Blog Studio (#tab-blog)]
   │  • Insert (+ New Blog Post / Import .md / Import .json)
   │  • Update (Notion Canvas, Properties, Type, Cover, Status, Auto-Save)
   │  • Delete (Confirmed + awaited Supabase write + rollback on failure)
   │  • Reorder (Move Up / Move Down)
   │  • Export (Single .md with frontmatter / Full Blog .json)
   ▼
[performMasterSave() + Debounced triggerAutoSave()]
   │
   ├──▶ Supabase PostgreSQL: public.portfolio_data (id='main') → JSONB data.blog[]
   ├──▶ Supabase Storage: bucket `portfolio-assets` (cover + inline images)
   ├──▶ localStorage (`samarth_portfolio_data`) + BroadcastChannel (`samarth_portfolio_sync`)
   └──▶ Optional Local Companion API (`/api/save` → updates data/portfolio-data.json ONLY, no per-post HTML folders)
   │
   ▼
[Public Frontend: data-sync.js]
   ├──▶ Main Site (`/` → `#blog .blog-cards`)     → renderIndexPage()      (published only)
   ├──▶ Blog Listing (`/blog/`)                    → renderBlogListPage()   (published + type/tag filters)
   └──▶ Dynamic Viewer (`/blog/:slug` or `/blog/view.html?slug=:slug`)
                                                   → renderBlogArticlePage() + sanitizeHtml()
```

---

## 2. Routing (No New HTML Files Per Post!)

| URL | Handler | Notes |
| :--- | :--- | :--- |
| `/blog/` | `blog/index.html` + `data-sync.js` | Shows all `status === "published"` posts, auto-generated `#tag` filter chips, and post type badges. |
| `/blog/:slug` (Vercel) | `vercel.json` rewrite → `/blog/view?slug=:slug` | Single dynamic reader for every article, tutorial, devlog, project-log, or note. |
| `/blog/view.html?slug=:slug` (Local) | `blog/view.html` + `data-sync.js` | Works directly on `http://localhost:3000` with zero static file generation. |
| `/assets/blog/default-cover.svg` | Vector fallback cover | Clean 1200×630 branded SVG used whenever a post has no cover image (replaces old `/favicon.ico` stretch bug). |

> **Important:** `admin/server.js` no longer auto-generates new physical `blog/<slug>/index.html` folders on `/api/save` — `data/portfolio-data.json` is kept updated cleanly without cluttering the repo with new HTML files.

---

## 3. Blog Post JSON Schema

Every entry inside `portfolio_data.data.blog[]` follows this exact structure:

```json
{
  "id": "post-1767090000000",
  "type": "article",
  "icon": "📝",
  "title": "Building a Fast Portfolio CMS",
  "slug": "building-a-fast-portfolio-cms",
  "url": "/blog/building-a-fast-portfolio-cms/",
  "description": "Short 1-2 sentence summary shown on homepage cards and previews.",
  "date": "December 30, 2026",
  "readingTime": "4 min read",
  "coverImage": "/assets/blog/default-cover.svg",
  "image": "/assets/blog/default-cover.svg",
  "tags": ["web", "supabase", "tech"],
  "status": "published",
  "featured": false,
  "author": {
    "name": "Samarth Haveliwala",
    "avatar": "https://npzqpcagdtnfuqhyngro.supabase.co/storage/v1/object/public/portfolio-assets/assets/profile/1.jpg",
    "bio": "Developer building open-source software, games, and hardware — from custom cameras to interactive web platforms.",
    "github": "https://github.com/samarth163-cloud"
  },
  "contentHtml": "<h2>Introduction</h2><p>Rich Notion HTML content...</p>",
  "updatedAt": 1767090000000
}
```

### Supported `type` Values (One Unified Blog System)
| Value | Badge Label | Best For |
| :--- | :--- | :--- |
| `article` | Article | General technical essays & writeups |
| `tutorial` | Tutorial | Step-by-step guides & how-tos |
| `devlog` | Devlog | Game dev / engineering progress logs |
| `project-log` | Project Log | Hardware / camera / rover build logs |
| `notes` | Notes | Short TILs, snippets & quick ideas |

### Supported `status` Values (Lifecycle)
| Value | Public Visibility |
| :--- | :--- |
| `draft` | Hidden from `/` and `/blog/` (previewable via link in Admin with draft banner). |
| `published` | Live on `/` (homepage `#blog`), `/blog/`, and `/blog/:slug`. |
| `archived` | Hidden from public listings, safely kept in Supabase backup. |

---

## 4. CRUD Operations (Insert, Update, Delete, Reorder)

| Action | Trigger in `/admin/` → `Blog Studio` | Internal Behavior |
| :--- | :--- | :--- |
| **INSERT** | `+ New Blog Post` / `+ New Article Draft` / `Import .md` / `Import .json` | Creates unique `id` + collision-safe `slug`, sets `type`, attaches default cover if empty, immediately calls `triggerAutoSave()` / `performMasterSave()`. |
| **UPDATE** | Edit Title, Icon, Type, Date, Tags, Cover, Excerpt, or Notion Canvas (`/` blocks, paste/drag image) → `Save Draft` / `Publish` | Updates `state.blog[]` live, auto-calculates reading time & slug, debounces cloud save via `triggerAutoSave()`, displays `Saving...` / `Saved ✓` badge in topbar. |
| **DELETE** | Trash icon on card or editor topbar | Confirms deletion, saves snapshot, calls `await performMasterSave()`, and automatically rolls back the UI if Supabase write fails. |
| **REORDER** | Up / Down arrow buttons on sidebar post card | Swaps positions in `state.blog[]`, persists via `await performMasterSave()`, reverts on failure. |
| **DUPLICATE** | Clone icon on sidebar post card | Creates a draft copy with unique slug/id and persists to Supabase. |

---

## 5. Markdown Import & Export Format

### Frontmatter Template (`.md`)
```markdown
---
title: My Awesome Devlog
slug: my-awesome-devlog
type: devlog
status: draft
date: December 30, 2026
readingTime: 4 min read
icon: 🚀
tags: [gamedev, unity, tech]
coverImage: /assets/blog/default-cover.svg
description: Short summary of the post.
featured: false
---

## Heading

Write normal **bold**, *italic*, `inline code`, [links](https://github.com/samarth163-cloud), and lists:

- First point
- Second point

```js
console.log("Hello from Notion Studio!");
```
```

- **Sample files included in this repo:**
  - [docs/sample-blog-post.md](docs/sample-blog-post.md) — ready-to-import Markdown post
  - [docs/sample-blog-backup.json](docs/sample-blog-backup.json) — ready-to-import JSON post backup

---

## 6. Bugs Fixed in This Upgrade

1. **`triggerAutoSave()` crash fixed:** Previously `createPostAction()` threw `ReferenceError: triggerAutoSave is not defined`, preventing new blog posts from auto-saving to Supabase. Now implemented with debounce + live save indicator.
2. **`+ Add Cover Image` popover fixed:** Previously `#cover-options-popover` was nested inside `#notion-cover-container` (which is `display: none` when a post has no cover), making the button appear broken. Moved outside into `#notion-cover-zone` so Upload / Cloud Media / URL / **Use Default Cover** always opens cleanly.
3. **Bad `/favicon.ico` default image fixed:** Replaced empty/favicon fallback across `data-sync.js`, `admin/admin.js`, `blog/index.html`, and `blog/view.html` with crisp vector [assets/blog/default-cover.svg](assets/blog/default-cover.svg).
4. **No new per-post HTML files:** `admin/server.js` now keeps `data/portfolio-data.json` synced without auto-generating new static HTML folders for every blog post.
5. **Safe CRUD + Empty State:** Awaited `performMasterSave()` with rollback on Delete/Reorder failure, slug collision protection, and clean empty-state prompt instead of auto-spawning fake `"Untitled Article"` posts after deleting the last post.
6. **Unified Dual Theme Support:** Works seamlessly in **both Neo Brutalist and Gazi Dark** themes (displaying post `type` badges nicely in both!).
