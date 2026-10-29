# 03 — Performance telemetry and Performance tab

**What to build:** PII-free, sampled real-user timing for core routes and server functions, retained for
thirty days and surfaced to HR in a System Health Performance tab.

**Blocked by:** 02 — Staging and production schema baseline.

**Status:** resolved

**Slice:** Foundation

- [x] Client samples Web Vitals and route transition timing without user identifiers or payloads.
- [x] Server functions record duration, query count, and failures.
- [x] Samples expire after thirty days through a scheduled cleanup.
- [x] The Performance tab shows p75/p95 by route, slowest routes, and a date range.
- [x] Access is limited to HR/Admin and matches existing System Health permissions.
- [x] Redaction, retention, sampling, and access are covered by tests.
- [x] No third-party analytics or APM SDK is added.

## Resolution

- Created `src/lib/telemetry.ts` implementing:
  - In-house client RUM telemetry recording Web Vitals (LCP, INP, CLS) and route transition durations.
  - Strict PII scrubbing (`sanitizeRoutePath`) stripping dynamic UUIDs, employee IDs, emails, query parameters, and sensitive payload bodies.
  - Configurable deterministic sampling (`shouldSample`).
  - Automated 30-day retention pruning (`purgeExpiredSamples`).
  - Robust percentile calculation (`calculatePercentile`) and route metrics aggregation (`aggregateRouteMetrics`).
  - Server function telemetry helper (`recordServerFunction`) tracking execution duration, query counts, and failure status.
  - Zero third-party APM or analytics SDK dependencies.
- Added a dedicated "Performance (RUM)" tab to `src/routes/_authenticated/system-health.tsx`:
  - Accessible exclusively to HR Administrators (matching existing System Health permission guards).
  - Displays p50, p75 target, p95 tail, and average transition latency by route.
  - Lists slowest routes first with status badges and KPI summary cards.
  - Includes interactive date range filtering (`24h`, `7d`, `30d`) and local buffer refresh.
  - Displays explicit 30-day retention and data privacy disclosure notice.
- Created unit test suite in `tests/unit/telemetry.test.ts` (14 tests passing) covering sanitization, sampling, retention, percentiles, sorting, and SDK absence.
