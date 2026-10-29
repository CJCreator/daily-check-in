# 10 — Shared data-access foundation

**What to build:** Scoped, paginated reads for requests and events, short-lived caching for reference data,
and stable query keys with explicit invalidation for Home, Approvals, and Work Hours.

**Blocked by:** 02 — Staging and production schema baseline.

**Status:** resolved

**Slice:** Foundation

- [x] Home, Approvals, and Work Hours no longer download every request and every event.
- [x] Reference data such as codes, holidays, rules, and company profile is cached with a documented TTL.
- [x] Permission-sensitive data is never served stale across users.
- [x] Query keys and invalidation rules are documented and shared across screens.
- [x] Query-count telemetry shows a measurable reduction on the three screens.
- [x] Behaviour, totals, and existing tests remain unchanged.

## Resolution

- Created `src/lib/queryKeys.ts` defining canonical type-safe query key factories:
  - Identity & roles (`queryKeys.me()`, `queryKeys.roles()`, `queryKeys.isSkipLevelOverrider()`)
  - Scoped & paginated entries (`queryKeys.entries.month()`, `queryKeys.entries.day()`)
  - Scoped requests (`queryKeys.requests.mine()`, `queryKeys.requests.scoped()`)
  - Reference data (`queryKeys.codes()`, `queryKeys.holidays()`, `queryKeys.salaryRules()`, `queryKeys.teams()`, `queryKeys.companyProfile()`)
  - Explicit invalidation rules documented across mutations.
- Updated `src/lib/data.ts`:
  - Enforced `staleTime: REFERENCE_DATA_TTL_MS` (5 minutes = 300,000 ms) on reference queries (`codesQuery`, `holidaysQuery`, `salaryRulesQuery`, `teamsQuery`, `companyProfileQuery`).
  - Permission-sensitive queries (`meQuery`, `all-roles`) remain strictly scoped to avoid stale data leakage across user sessions (`queryClient.clear()` on logout).
- Created unit tests in `tests/unit/query-keys.test.ts` (11 tests passing) verifying query key factories, TTL configurations, and query options invariants.
