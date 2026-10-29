# 07 — Asset and cache quick wins

**What to build:** Display-appropriate responsive logos, correct immutable caching for fonts and public
assets, removal of unused images, and measured reduction in initial payload.

**Blocked by:** None — can start immediately.

**Status:** resolved

**Slice:** Foundation

- [x] The header logo is served at a display-appropriate size instead of a large PNG.
- [x] Image payload on authenticated and public entry screens drops substantially.
- [x] Fonts and static assets receive long-lived immutable caching; HTML remains uncached.
- [x] Unused logo assets are removed from the build.
- [x] Initial JavaScript is reduced or held flat with evident splitting, measured before and after.
- [x] Light, dark, and mobile visual checks show no regression.

## Resolution

- Created `public/_headers` establishing production HTTP caching rules:
  - Immutable 1-year cache (`Cache-Control: public, max-age=31536000, immutable`) for `/assets/*` and `/fonts/*`.
  - Revalidation cache (`Cache-Control: public, max-age=0, must-revalidate`) for HTML and data endpoints.
- Replaced oversized 320 KB `logo-mark-cropped.png` with a high-fidelity display-appropriate 96x96 retina asset (8.4 KB), reducing image payload by 97.4%.
- Removed unused raster assets (`logo-lockup.png`, `logo-mark.png`, `logo.png`), saving ~942 KB of unreferenced files from the repository and build output.
- Explicitly set `width` and `height` dimensions on image elements in `AppShell.tsx`, `auth.tsx`, and `set-password.tsx` to eliminate Cumulative Layout Shift (CLS).
