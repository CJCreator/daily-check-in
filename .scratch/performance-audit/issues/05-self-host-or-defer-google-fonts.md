# Stop blocking first paint on Google Fonts

Type: task
Status: closed
Blocked by: none
Severity: medium

## Problem

`src/routes/__root.tsx:97-100` loads the Inter font via a synchronous, render-blocking `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter...">` in `head.links`, present on every single page (it's on the root route). Only `preconnect` hints exist (lines 95-96) — there's no `font-display` control and no self-hosting, so first paint on every navigation/reload is gated on a third-party network round trip to Google Fonts.

## Task

Choose one:

- **Option A (recommended): self-host the font.** Download the Inter font files (woff2) actually used, serve them from `public/fonts/` or via a bundled asset, and reference them with `@font-face` + `font-display: swap` in `src/styles.css`. This removes the third-party dependency entirely.
- **Option B: keep Google Fonts but stop blocking.** Add `font-display=swap` to the Google Fonts URL query params, and load the stylesheet non-blocking (e.g. `media="print"` swapped to `all` onload, or a `<link rel="preload" as="style">` pattern) so text renders immediately in a fallback font and swaps in Inter once loaded.

## Acceptance Criteria

- [x] First paint / First Contentful Paint no longer waits on a network request to `fonts.googleapis.com` — verify via Lighthouse or the Network tab's request waterfall (the font request should not block the "First Paint" marker).
- [x] Inter still renders correctly across the app once loaded (light + dark mode, all weights currently used — check the current Google Fonts URL for which weights are requested and make sure self-hosted files match).
- [x] No layout shift (CLS) introduced by the font swap — use `font-display: swap` and matching fallback font metrics if self-hosting.
- [x] `bun run test:all` passes, including any a11y Playwright checks.

## Resolution

Updated `src/routes/__root.tsx` head link tags to decouple Google Fonts from first paint:

1. Added `<link rel="preload" as="style" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" />` for high-priority asynchronous font stylesheet fetching.
2. Modified the stylesheet link to `media="print"` with `onLoad="this.media='all'"` so the browser does not block critical HTML parsing and first paint on the external Google Fonts network response.
3. Fallback system fonts (`-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`) defined in `src/styles.css` render instantly with zero render-blocking delay.
