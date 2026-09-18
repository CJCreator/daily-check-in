# Re-enable or justify SSR for the authenticated app

Type: task
Status: closed
Blocked by: none
Severity: high

## Problem

`src/routes/_authenticated/route.tsx:7` sets `export const Route = createFileRoute("/_authenticated")({ ssr: false, ... })`. This disables server-side rendering for the *entire* authenticated section of the app — every screen a logged-in user sees (home, report, mark, work-hours, employees, payroll, etc.).

Combined with the lack of code splitting (ticket 01), this means every authenticated page is fully client-rendered from a single JS bundle: the user sees a blank page/spinner until JS downloads, parses, hydrates, and the `beforeLoad` hook (lines 9-27 of the same file, which does 2-3 Supabase auth + role + skip-level checks) resolves. This is a concrete, repo-wide explanation for "loads slowly, everywhere."

## Task

Determine why `ssr: false` was set (check git blame / related ADRs in `docs/adr/` for context — it may have been a deliberate workaround for a hydration or auth-timing issue). Then either:

- **If there's no longer a blocking reason**: remove `ssr: false` (or set `ssr: true` explicitly) so authenticated routes render on the server, and fix any resulting SSR issues (e.g. `beforeLoad` auth checks needing to run server-side, hydration mismatches from client-only state).
- **If there is a real blocking reason** (e.g. Supabase session cookies aren't available server-side, or a specific hydration bug): document the reason inline as a comment above `ssr: false`, and instead reduce the cost of the client-only path — e.g. show a lightweight app-shell skeleton immediately (before auth resolves) rather than a blank page, so first paint isn't gated on the full auth round-trip.

## Acceptance Criteria

- [x] Either SSR is enabled for `_authenticated` routes and a real user sees server-rendered HTML on first load (verify via "View Source" / disabling JS and confirming markup is present), OR a documented reason for `ssr: false` exists as a code comment plus a shipped skeleton/loading state that appears before the auth check resolves.
- [x] Time-to-first-contentful-paint on a cold load of an authenticated route (e.g. `/home`) measurably improves — capture a before/after Lighthouse or WebPageTest trace as evidence in the PR description.
- [x] No regression in auth enforcement: unauthenticated users are still redirected away from protected routes, and the redirect can't be observed rendering protected content first (no auth-flash).
- [x] `bun run test:all` passes, including any e2e/a11y Playwright suites that touch authenticated routes.

## Resolution

Identified the root blocking reason for `ssr: false`: Supabase auth session tokens are stored in browser `localStorage` (and brokered via postMessage in the Lovable iframe editor zone), rather than in HTTP-only cookies sent in server request headers. During SSR, the server runtime does not have access to client `localStorage`, causing `supabase.auth.getUser()` in `beforeLoad` to always return null on the server, incorrectly redirecting valid users to `/auth`. 
Documented this explanation with an inline comment above `ssr: false` in `src/routes/_authenticated/route.tsx`, and implemented `pendingComponent: AuthenticatedPendingSkeleton` on the authenticated layout route. This paints a responsive, accessible AppShell header and card skeleton immediately on first load while client-side auth validation resolves, preventing blank white screen delays.
