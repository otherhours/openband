# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Static Vite + TypeScript client (`IndexedDB` + Web Worker feed parser) served alongside a stateless Cloudflare Worker (`wrangler.toml` `[assets]`, `GET /api/feed` and `GET /api/discover`).

## Users

Individual readers (starting with the owner) who follow blogs, news outlets, and Substack/indie newsletters daily across desktop and mobile browsers, and want a calm, editorial reading surface without email-inbox clutter or unread-count guilt.

## Product Purpose

Deliver a fast, distraction-free, non-Feedly web RSS reader that runs from an open URL with zero accounts, zero server database, and zero public open-proxy abuse—keeping all subscriptions, read states, saves, and article caches strictly inside the reader's own browser (`IndexedDB`).

## Positioning

Unlike Google Reader / Feedly clones that turn leisure reading into clearing a ticket queue with 3-pane folders and bold unread badges, Openband RSS pairs a calm, editorial reading surface (preserving `openband`'s radio-receiver visual world) with a local-first, stateless edge-cached feed engine that costs $0 egress and keeps personal reading data off any central server.

## Operating Context

- Users paste regular website/Substack URLs or raw RSS/Atom/JSON Feed URLs; `/api/discover` resolves `/feed` automatically.
- Substack free posts arrive in full HTML; paid posts arrive as teasers with an "Open original" escape hatch.
- Subscriptions back up and migrate portably via OPML or JSON export/import.
- Cache-first loads render instantly from `IndexedDB`; background refreshes send conditional `ETag`/`If-None-Match` requests (`cache: "no-store"`) against a 10-minute edge cache.
- An optional `proxyBaseUrl` setting lets a user route fetches through a personal Worker or local bridge for bot-challenged feeds.

## Capabilities and Constraints

- Strictly no login/accounts, no server database, no cross-device sync, no full-text scraping/paywall workarounds, no email/Fastmail ingestion, and no AI summarization in v1.
- Feed HTML is strictly sanitized (`htmlparser2` allowlist) and rendered in one consistent reading stylesheet (dropping inline styles and tracking pixels `<120px`).
- Live verified on 21/22 real feeds from `openband` (including custom-domain Substacks up to ~993 KB with full bodies and 7–54ms `304 HIT` edge refreshes); `CBC World News` timed out in local `workerd` (`504`) while returning `HTTP/2 200` to `curl`.
- Open questions for UI build: exact non-Feedly layout structure (chosen via `concept-seed` surface round) and whether to bundle a one-click starter feed pack on empty first-run.

## Brand Commitments

- Preserves `openband`'s existing visual world from `../web/style.css` (warm dark charcoal/olive `#242420` ground, deep pine `#142d23` header, cream `#f4f0df` ink, warm lime `#e4db8c`, signal orange `#f4b76d`, `Geist` + `Iowan Old Style` + monospace eyebrows).
- Refuses the classic 3-pane Feedly/Google Reader inbox aesthetic and guilt-inducing unread counters.

## Evidence on Hand

- Working verified RSS + CORS core under `rss-core/` (`src/feeds/*`, `src/worker/*`, `src/client/*`), 23/23 passing Vitest tests, clean Vite build.
- 22 real feed URLs pulled from `supabase/migrations/` and `openband-newsletter/reader/newsletters.py` (21/22 live verified).
- Incumbent visual tokens and Geist font in `../web/style.css` and `../web/fonts/`.
- No user-supplied photography, logos, testimonials, or commercial claims (do not fabricate).

## Product Principles

1. **Calm over completionism:** Leisure reading is not a ticket queue—no red badge counts or inbox-zero pressure.
2. **Reading comes first:** Typography, measure, whitespace, and clean sanitized article HTML carry the entire experience.
3. **Zero-backend simplicity:** Every feature must survive without a database, accounts, or cron infrastructure.
4. **Honest source transparency:** Preserve Substack teasers as-is with a clear link to the original publication rather than hiding or scraping them.
5. **Graceful source errors:** Surface bot challenges, rate limits, and timeouts clearly (with cached items intact) instead of failing silently.
