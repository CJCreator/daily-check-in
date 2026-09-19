# Cache the authenticated layout's auth/role checks so navigation stops re-issuing four queries

Type: task
Status: closed
Blocked by: none
Severity: high

## Problem

`src/routes/_authenticated/route.tsx` guarded every authenticated screen from a single `beforeLoad`. TanStack Router runs `beforeLoad` on **every navigation** — `load-matches.js` (`handleBeforeLoad` → `queueExecution` → `executeBeforeLoad`) has no "already succeeded" gate, so a matched route's `beforeLoad` is re-invoked on each click, not just on first entry.

That handler issued four sequential Supabase round trips before the destination route could render:

1. `supabase.auth.getUser()` (network call against the auth server, not the local session)
2. `supabase.from("user_roles").select("role")`
3. `supabase.from("employees").select("id, offboarding_status")`
4. `supabase.from("employees").select("id", { count: "exact", head: true }).eq("skip_level_manager_id", …)`

None of it was cached: the calls were raw Supabase client calls, so they bypassed the React Query cache entirely (`staleTime: 60_000` in `src/router.tsx` only ever governed hook-based queries). Every in-app navigation therefore paid ~4 network round trips before painting — a repo-wide cause for the "interacting after load feels slow" report, and one the first pass missed because it audited bundles, not per-navigation data cost.

The same bundle was fetched a second time on cold load by `AppShell`'s `useQuery(meQuery)` (`src/components/AppShell.tsx`), which issues `getUser()` + the same `user_roles` / `employees` selects — deduped against other components by React Query, but never against `beforeLoad`.

## Task

Resolve the auth/role/employee bundle through the router's `QueryClient` in `beforeLoad` instead of raw Supabase calls, so navigations within `staleTime` are cache hits and the work is shared with `AppShell`.

## Acceptance Criteria

- [x] `beforeLoad` no longer issues raw `supabase` calls.
- [x] The role/reachability guard still runs on every navigation and still redirects unauthenticated users to `/auth` and unauthorized paths to `/home`.
- [x] The skip-level override check still gates `/approvals`.
- [x] `bun run build` passes and the existing suite (`bun test tests/unit tests/integration tests/perf`) stays green.
- [x] No new TypeScript errors (`tsc --noEmit` compared against a stashed baseline).

## Resolution

Rewrote `beforeLoad` in `src/routes/_authenticated/route.tsx` to resolve everything through React Query:

```ts
beforeLoad: async ({ location, context }) => {
  const me = await context.queryClient.ensureQueryData(meQuery);
  if (!me) throw redirect({ to: "/auth" });
  …
  const skipLevelOverride = await context.queryClient.ensureQueryData(
    isSkipLevelOverriderQuery(employee?.id),
  );
  …
}
```

`meQuery` already performs exactly the `getUser()` + `user_roles` + `employees` work the handler duplicated, and `isSkipLevelOverriderQuery` is the existing count-only HEAD query. Because the router's `QueryClient` carries `staleTime: 60_000`, the first navigation of a session pays the cost once and every subsequent navigation within the window makes **zero** auth requests. Cold load also drops from `beforeLoad` (4 requests) + `AppShell`'s `meQuery` (3 requests) to just the `ensureQueryData` set, with `AppShell` reading the populated `["me"]` cache entry.

Behavior is preserved: `meQuery` returns `null` when there is no user (so the `/auth` redirect is unchanged), the alumni allow-list, `canReachPath` guard, and skip-level override all still run on every navigation, and `signOut` in `AppShell` still calls `queryClient.clear()` so the cache cannot outlive a session.

Verified: `bun run build` succeeds; `bun test tests/unit tests/integration tests/perf` → 91 pass / 0 fail; `tsc --noEmit` shows the same 17 pre-existing errors as the stashed baseline and no new ones. No browser network trace was captured (see "Not yet specified" on the map).
