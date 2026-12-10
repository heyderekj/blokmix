# Blokmix archive (paused December 2026)

Blokmix is paused. Derek stopped work on December 9–10, 2026 to focus on Koati and other projects, and may come
back to it. This page is the one place to start from cold: what Blokmix was, where everything lives, what is
still running, what was left half done and where the thinking had got to. The step-by-step recovery is in the
[restart runbook](restart.md).

## At a glance

| | |
| --- | --- |
| Status | Offline since December 9, 2026. Laravel Cloud production stopped, Push to Deploy off, database and bucket exported then deleted, public traffic blocked at Cloudflare. |
| Last production commit | `ebfa0a29fd8ce66b8a9d1fe7ea087dfcc9b0df3e` on `heyderekj/blokmix` `main` (PR #58, "Build editable section grids and content-first site drafts") |
| Data | Private archive at `~/Blokmix-Archive/2026-12-09` on Derek's Mac: database dumps, 36 uploaded objects, saved environment config and credentials, checksums. Not in Git. Make an encrypted second copy if it must outlive that Mac. |
| Code | [heyderekj/blokmix](https://github.com/heyderekj/blokmix) (the app) and [heyderekj/blokmix.com](https://github.com/heyderekj/blokmix.com) (the website and edge Worker) |
| Restart | [docs/restart.md](restart.md) |
| Built | November 5 – December 9, 2026: about 140 commits, 58 pull requests, by Derek with Claude Code and Codex |

## What Blokmix is

A visual workspace for starting a website from layouts, themes and palettes that already work, built in or clipped
from sites you like, mixed into something that is yours under one style guide, then handed as a packet to an agent
that builds Astro or Next.js. What comes back only adds options and never changes your picks. The audience is
non-designers first. See [simple-vision.md](simple-vision.md), [audience-and-scope.md](audience-and-scope.md) and the
product sections of the root `CLAUDE.md`, which is the most complete description of how every part works.

## How it is built

- **App** (`heyderekj/blokmix`): Laravel 13 + Inertia 3 + React around `resources/js`. Pure TypeScript core
  (`core/`), zustand store with undo (`state/`), sandboxed iframes for sections (`frame/`), UI (`ui/`). The board
  also runs alone on Vite without Laravel (`npm run dev`, the browser-only mix at `/local`).
- **Data**: Postgres. Mixes (`mixes`, `mix_versions`, `mix_drafts`), members and share links, clips, style guides,
  collections, publications, waitlist, billing orders, the site library (`library_*`). Uploads and published pages
  on an S3-compatible bucket (disk `uploads`).
- **Layouts and themes**: built-in layouts in `samples/clips/`, themes in `samples/skins/`, directions in
  `samples/directions/`, starters in `samples/starters/`. All linted in `npm test`.
- **Agents**: every board action is a command (`core/commands/schema/`), exposed in the browser
  (`blokmix.run`), over a local MCP bridge (`npm run mcp`) and through a hosted connector (Passport OAuth). See
  [agent-iterations.md](agent-iterations.md).
- **Capture**: a Chrome MV3 clipper in `extension/`, and an offline site-library engine (`scripts/library/`).
- **Suggestions**: Jev (TypeSafe) for fast ranking and placing, and a Claude Haiku "reader" that turns free text
  into closed-list picks. Both optional and server-keyed.
- **Website** (`heyderekj/blokmix.com`): a static Astro site on the Koati Astro template, served by a Cloudflare
  Worker that also forwards the app's paths (`worker/edge-paths.json`, mirrored in [edge-paths.json](edge-paths.json))
  to Laravel Cloud, so app and website share one domain.

## Hosting, domains and services

What each piece was and where it stands now. Credentials and exact values are in the private archive, never here.

| Piece | Where | State after the pause |
| --- | --- | --- |
| Laravel app | Laravel Cloud, org Testament Made, app `blokmix`, env `production`, us-east-1, Flex 512 MiB, PHP 8.5, Node 26 | Stopped, Push to Deploy off. Environment kept so it can be reopened. |
| Database | Laravel Cloud Serverless Postgres 18, cluster `blokmix` | Exported, verified by restore, then deleted. |
| Uploads | Laravel Cloud bucket `blokmix_production` (disk `uploads`) | Exported (36 objects, 794 KB), then deleted. |
| Website + proxy | Cloudflare Worker `blokmix-com`, custom domains `blokmix.com` and `www.blokmix.com` | Worker and bindings kept. Cloudflare custom rule "Blokmix temporary shutdown" blocks both hostnames. `workers.dev` off. `preview_urls` is still `true` in the website's `wrangler.jsonc`. |
| Website deploys | GitHub Actions `deploy.yml` in `blokmix.com`, on every push to `main` except README, AGENTS and LICENSE changes, using `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` | Still armed. A merge to the website's `main` redeploys the Worker (the shutdown rule still blocks traffic). |
| Publishing | `blok.page`, a custom domain on Laravel Cloud for published mixes (`blok.page/<code>/<slug>`) | Returns 404 while production is stopped. Domain registration kept. |
| Email | Laravel Cloud Email with Resend, sender `hello@notifications.blokmix.com`, DNS on Cloudflare | Sender configuration kept. |
| Payments | Polar (Blokmix organization), product `site` ($30 per shipped site), webhook `https://blokmix.com/api/polar/webhook` | Pricing was gated by `BLOKMIX_PRICING_ENABLED`. Organization and product kept. |
| Suggestions | TypeSafe (`TYPESAFE_API_KEY`), Anthropic (`ANTHROPIC_API_KEY`), Unsplash (`UNSPLASH_ACCESS_KEY`) | Keys only in the archive's saved config. Nothing calls them while the app is stopped. |
| Analytics | Fathom (`PUBLIC_FATHOM_SITE` on the website) | Unknown whether the site is still in Fathom. |
| App CI | GitHub Actions `ci.yml` in `blokmix` (tests, typecheck, both builds) | Runs on push and PRs only; does not deploy. |

## Pricing as built

Free to make; $30 a site, once, when you ship it (download the full export, copy the build prompt or code, hand a
version to an agent). Storage guardrail 100 MB per owner, 10 GB once paid. Old $25 one-time Plus accounts and
everyone during `waitlist_mode` ship for free. Details in [pricing.md](pricing.md).

## Work left on branches

Both repositories still have many `codex/` and `claude/` branches. Everything below is on a remote branch but not on
`main`. Every other branch holds only work already on `main` (merged, or the same change landed under another
commit) and can be deleted whenever.

**heyderekj/blokmix**
- `codex/license-and-readme`: product-facing README and roadmap refresh (the O'Saasy LICENSE itself is already on
  `main`).
- `codex/sample-handoff-and-controls`: a public sample handoff, shipping and app control polish, shipping docs.
- `codex/pricing-handoff`: one commit reconciling pricing with `main` (small: 3 files).

**heyderekj/blokmix.com**
- `codex/feature-navigation`: illustrated feature guides with hands-on demos and refined navigation (the biggest
  unmerged piece, 22 files).
- `codex/low-tide-preview-frames`: refined Low Tide homepage preview frames.
- `koati/open-my-mixes`: two small Koati-card fixes to the Features menu and the Open My Mixes button.

The last Codex job, `codex/blokmix-layout-foundation` (editable section grids, content-first drafts), merged as PR #58
and is the last production deploy. The shutdown itself (this archive's runbook) landed on `main` on December 9.

## Where the thinking had got to

In early December Derek reconsidered what Blokmix should be:

- **Dropped**: utility side ideas (site audit, snapshots, email, Figma, competitor watch), a section picker for
  agents, a brand-kit generator (crowded: Branda, HubSpot), and plain capture-to-agent (crowded: Web to MCP,
  DivMagic, MiroMiro, CopyAnything).
- **Explored, December 3**: Blokmix as the references and brand intake for Koati ("Show Koati what you mean"):
  a reference on a Koati card and an auto-filled Brand kit from a client's site.
- **Where it landed, December 4**: "a different Relume" that makes building a site casual and fun and pushes the
  website-builder industry forward. Shuffle sections with a slot-machine reel, lock the ones you love, vibe dials
  that morph the whole page, remix a vibe from any site with the capture engine, export to Webflow, Framer or code,
  no hosting. Very simple, a handful of things done really well, tiny and fast like Raycast, playful. For Derek,
  freelancers and agencies first; whether "casual" means designers or non-designers was still open.
- **Prototype**: [prototypes/blok-page-playground.html](prototypes/blok-page-playground.html), one self-contained
  page meant for blok.page. Space mixes every unlocked section, each section has ‹ n of 4 ›, shuffle and lock with a
  "why it works" line, a vibe rack (Blokmix's dot-matrix pad plus contrast, rhythm, whitespace, roundness and type
  personality dials, 8 hues, light/dark, feels), V mixes the look, Z undoes, P previews, words edit in place. Four
  options each for hero, features, pricing and footer on a made-up site, "Fernway". Open it in a browser.
- **Undecided**: building the fun builder on Laravel Rust (public beta 0.x, December 2026) as a local app layer,
  possibly desktop through the community `laravel-rust-tauri` crate, versus web-first at blok.page.

**Decision, December 10**: pause, with nothing shut down or deleted (services, domains and branches all stay as
listed above). The likeliest way back is smaller than the full app: a simple capture tool (references and a brand
kit from sites a client likes) as a standalone sister app to Koati, the way ReviseMy is. The capture extension
(`extension/`) and the site-library engine are the parts to start from.

Much of the fun-builder idea already exists in this codebase and could be lifted out: the reel
(`core/reel.ts`, `ui/motion/reel.ts`), the dot matrix (`ui/panels/guide/DotMatrix.tsx`), themes and directions,
locking, the capture engine and the exporters.

## Open ideas

Written up before the pause and still current: [roadmap.md](roadmap.md) (capture what you like, bring it back,
capture straight to your account), [directions.md](directions.md) (Next), [bagui-gaps.md](bagui-gaps.md),
[capture-issues.md](capture-issues.md), [layout-coverage.md](layout-coverage.md). Collections still lack the server
sync (see `CLAUDE.md`).

## Coming back

1. Read this page, then [restart.md](restart.md).
2. Decide what to bring back: the full app, only the website, or a fresh start on the fun builder.
3. To run it locally with no hosting at all: `npm ci && npm run dev` (the board on Vite, no Laravel), or
   `composer install && npm run dev:laravel` with a local database.
4. Check what dependencies and services changed in the meantime (Laravel, Inertia, Laravel Cloud, Cloudflare,
   Polar, Resend, the Claude model in `config` for the reader) before deploying anything.
