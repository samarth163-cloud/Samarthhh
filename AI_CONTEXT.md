# AI_CONTEXT.md — Samarth Haveliwala Portfolio & Admin Suite

> **Purpose:** Fast, authoritative handoff context for AI coding assistants on any new machine. Read this file first before asking clarifying questions or modifying code.

## 1. Project Overview
- **Repo:** `https://github.com/samarth163-cloud/Samarthhh.git` (default branch: `main`)
- **Stack:** Vanilla HTML / CSS / JavaScript + static Vercel hosting (`cleanUrls: true`, `trailingSlash: false`) + lightweight local Node companion server (`admin/server.js`)
- **Design System:** Retro Neo-Brutalist print aesthetic (`2.5px` solid borders, hard drop shadows, crimson `#e52521` accent, Anton / Space Grotesk / Space Mono). Supports light & dark themes synced via `localStorage` (`theme`) and cross-tab `storage` events.
- **User Language Preference:** User often writes in **Hinglish / Hindi**. Keep explanations short, clear, and direct.

## 2. Authoritative Data Flow & Backend (Supabase)
> Note: `README.md` is older and does not reflect the Supabase migration. Follow this architecture instead:

1. **Primary Cloud DB:** Supabase PostgreSQL (`public.portfolio_data`, single row `id = 'main'`, JSONB column `data`, `updated_at`).
2. **Auth:** Supabase Auth (`/auth/v1/token`) — admin credentials are **never** hardcoded. Active session is stored in `localStorage` under `samarth_supabase_auth_session`.
3. **Storage / CDN:** Supabase Storage bucket `portfolio-assets` (public read). Images, avatars, blog covers, and resume documents are uploaded here.
4. **Client Cache & Sync:** `localStorage` (`samarth_portfolio_data`) + `BroadcastChannel("samarth_portfolio_sync")` for 0ms hydration and cross-tab updates.
5. **Fallback JSON:** `/data/portfolio-data.json` (served with `no-cache` headers via `vercel.json`).
6. **Public Config Location:** Project URL & anon key live in `data-sync.js`, `admin/admin.js`, and `tests/test-suite.js` (keep `service_role` keys and passwords out of git).

## 3. File & Route Map
| Route | File(s) | Purpose |
| :--- | :--- | :--- |
| `/` | `index.html`, `style.css`, `script.js`, `data-sync.js` | Main portfolio (Hero `#header-wrapper`, `#about-me`, `#showcase`/`#portfolio`, `#blog`). |
| `/resume/` | `resume/index.html`, `resume/resume.css`, `resume/stats.js`, `resume/pixels.js` | Interactive web resume hydrated by `data-sync.js`. Download button opens `/resume/view` in a new tab (no `download` attr). |
| `/resume/view` | `resume/view.html` | Chrome-style document viewer: **PDF.js** (`3.11.174`) for `.pdf` + **JSZip & docx-preview** (`0.3.3`) for `.docx`/`.doc`, thumbnails, zoom, rotate, mobile gestures, floating download bar. |
| `/blog/` | `blog/index.html`, `blog/blog.css`, `blog/blog.js` | Blog listing hydrated dynamically from `state.blog`. |
| `/blog/:slug` | `blog/view.html` (via `vercel.json` rewrite -> `/blog/view?slug=:slug`) | Dynamic article viewer; no manual HTML file needed per post. |
| `/admin/` | `admin/index.html`, `admin/admin.css`, `admin/admin.js` | Full CMS (~6,700+ lines): Projects (+ GitHub API auto-fetch), Resume Editor (drag-and-drop upload), About, Hero, Blog Studio, Cloud Media Manager (folders, recursive crawl, grid/list), Backup & GitHub auto-deploy. |
| Local API | `admin/server.js`, `admin/blog-sync.js` | Optional local Node server (`PORT=3000`): `/api/save` (writes `data/portfolio-data.json` + syncs blog HTML + `index.html` title/avatar), `/api/upload-image`, `/api/data`. |
| DB Setup | `supabase-setup.sql` | RLS policies + `portfolio-assets` bucket definition. |
| Tests | `tests/test-suite.js`, `tests/test-server.js` | 36 automated code/live-Supabase/auth/storage assertions + 6 HTTP route checks. |

## 4. Critical Rules & Gotchas (Do Not Break)
1. **Editing `admin/admin.js`:** It is large (~6,700+ lines). Always search for target lines and use targeted edits; never rewrite the whole file.
2. **Supabase Auth & Save Flow (`admin/admin.js`):**
   - `getOrRefreshAuthSession(forceRefresh)` checks both `expires_at` and JWT `exp` (`decodeJwtExp`). On HTTP `400/401/403` refresh failure, it clears the stale session (`setAuthSession(null)`) and returns `null`.
   - `performMasterSave()` and `syncToSupabase()` retry once on HTTP `401` after force-refreshing. If still unauthorized, save draft to `localStorage`, set badge red, and call `setAuthenticated(false)`.
   - Project insert/edit/delete/reorder handlers **must `await performMasterSave()`** before showing success toast (revert state on delete/reorder failure).
   - Keep `isSavingMaster` lock and exact error text (`Cloud save failed` / `Cloud save rejected`) — tested by `npm test`.
3. **Supabase Storage Rules:**
   - Always encode nested object paths segment-by-segment: `split("/").map(encodeURIComponent).join("/")`.
   - Keep `allowed_mime_types` in mind: `supabase-setup.sql` restricts `portfolio-assets` to image MIME types, so `uploadSupabaseStorageFile` currently uploads `.pdf`/`.doc`/`.docx`/`.txt` with `Content-Type: image/png` to avoid HTTP 415. Do not remove this workaround unless the bucket MIME list is updated in Supabase first.
   - No silent base64 fallback on image upload failure (tested by `npm test`).
4. **`data-sync.js` Security & Test Contracts:**
   - Must keep `sanitizeHtml`, `fetchSupabaseData`, `renderBlogListPage`, `renderBlogArticlePage`.
   - Must never reintroduce undeclared `loaded` variable or hardcoded `sam / 123` credentials.
5. **UI / Scroll / Cursor Fixes (`script.js` & `style.css`):**
   - Custom cursor (`.cursor` & `.cursor2`) uses fixed negative margins + `translate3d(x, y, 0)` (do **not** use `calc(x - 50%)` — CSS percentages break concentric tracking). Hidden until first mousemove (`body.cursor-visible`), disabled on mobile/coarse pointers.
   - Scroll indicator (`.scroll-indicator`) intentionally leaves the top Hero (`#header-wrapper`) **neutral (no red)** and activates the **2nd dot red** on `#about-me`, using `getBoundingClientRect().top + window.scrollY`.
6. **Resume Preview Link:** Keep `/resume/` Download button navigating to `/resume/view` in a new tab (do not add the HTML `download` attribute there).
7. **Deployment:** Pushing to `main` triggers Vercel deploy automatically. Do not modify `vercel.json` `cleanUrls` or `/blog/:slug` rewrite without testing.

## 5. Current Completed State (Latest Commits on `main`)
- `5c6356f` — Fixed `Supabase Error` on save/insert/update/delete (clear stale JWT on refresh failure, 401 retry once, await project saves, red status dot).
- `73196bb` — Hero scroll indicator neutral; 2nd dot turns red on `#about-me` using doc-relative top.
- `4d0d4cf` — Synchronized concentric custom cursor tracking + scroll indicator fix.
- `5f1615d` / `ea3a23e` / `2353171` — Chrome-style `/resume/view` with PDF.js + `.docx`/`.doc` (`docx-preview`) preview & mobile gestures.
- `911c613` — Cloud Media Manager folder navigation, recursive crawl, breadcrumbs, grid/list toggle.
- `a44beae` / `2274639` / `7536468` — Drag-and-drop resume upload, 415 MIME fix, auto-save live.
- `d590f46` / `e285b68` / `6e72152` / `330859f` — Dynamic blog routing (`/blog/view`), Notion Studio CMS, cover images & drafts.
- `eba27fc` — Dark/light theme toggle & cross-tab sync fix.

## 6. Commands & Verification Workflow
```bash
# Local companion server (http://localhost:3000)
npm run dev

# Syntax check after editing JS
node --check admin/admin.js
node --check data-sync.js
node --check script.js

# Full verification (36/36 assertions + 6/6 HTTP 200 routes)
npm test
```

## 7. Known Open Item
- **Security (Manual Supabase Action):** Live check showed `public.portfolio_data` previously accepted anonymous (`anon`) writes. Run `supabase-setup.sql` in the Supabase SQL Editor if RLS policies have not been applied yet.
