# 27 — Work-hours dashboard performance

**What to build:** A work-hours dashboard that loads only today's leave context, consolidates its queries,
and computes hierarchy and team rollups once per data change.

**Blocked by:** 10 — Shared data-access foundation; 05 — Navigation shell and hubs.

**Status:** ready-for-agent

**Slice:** Payroll + HR

- [ ] The dashboard no longer downloads all leave requests and events to build today's leave set.
- [ ] Sessions and breaks load without a second-stage key built from every session identifier.
- [ ] Hierarchy and team rollups are memoized; salary-rule lookups are not repeated per employee.
- [ ] The dashboard is interactive under 2s at 500 employees.
- [ ] Filters, search, expand/collapse, and the employee timeline behave unchanged.
- [ ] Tests cover leave filtering, rollups, and the performance guard.
