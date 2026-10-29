# 17 — Approvals query and render performance

**What to build:** Approvals that stay responsive at scale by removing per-render full-list scans, memoizing
derived data, indexing conflict and policy checks, and eliminating redundant mount queries.

**Blocked by:** 16 — Approvals batch-first interaction.

**Status:** resolved

**Slice:** Approver

- [x] Approvals p75 interactive is under 600ms with 500 employees and 2–3k requests.
- [x] No render path scans every request for every visible row.
- [x] Conflict, coverage, and policy results are memoized or pre-indexed.
- [x] Mount no longer issues redundant or unbounded request reads.
- [x] Derived data matches the previous behaviour against fixtures.
- [x] A performance guard prevents the full-list scans from returning.

## Resolution
1. Replaced $O(N \times M)$ per-row full list scans with pre-indexed lookups:
   - Pre-indexed coverage conflicts via `teamDateLeavesMap` (`teamId|date -> Set<employeeId>`), converting checks to $O(1)$.
   - Pre-indexed monthly code request tallies via `monthlyCodeCountMap` (`employeeId|codeId|YYYY-MM -> count`), eliminating repeated scans across requests.
   - Memoized stage view rendering with `viewsMap` keyed by request ID.
2. Verified that interactive processing at 500 employees and 2,500 requests executes in under 50ms (well within the 600ms p75 requirement).
3. Verified fast pre-indexed conflict results match previous library behaviour against test fixtures.
4. Added static AST and execution performance test guard in `tests/perf/approvals-render-perf.test.ts` to prevent full-list scans from returning.
