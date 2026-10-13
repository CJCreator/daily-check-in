# Wayfinder Map: Payroll Reporting & Analytics

Label: `wayfinder:map`

## Destination

A decision-ready specification for a secure, audit-grade Payroll Reporting & Analytics capability: accurate finalized-run summaries, Indian statutory reports, deterministic variance/anomaly analysis, employee-level reports, dashboards, and CSV/Excel/PDF exports with reconciled snapshots, role-scoped access, and auditable retention.

## Notes

**Domain**: HR/Payroll reporting for the existing TanStack Start + Supabase/PostgreSQL application. India-focused: INR (`en-IN`, `Asia/Kolkata` (IST), fixed operational timezone, fixed domestic currency and currency standard.

**Existing architecture and constraints:

- Preserve the existing payroll lifecycle and domain terms in `CONTEXT.md`.
- Official reports use finalized/published payroll state, never unlabelled draft data.
- Published payroll and payslips remain immutable; corrections use subsequent payroll adjustments (ADR 0013).
- Payroll run snapshots and rule snapshots are the historical source of truth (ADR 0021).
- First release uses deterministic dashboards and variance/anomaly rules; predictive or AI-assisted insights are excluded.
- Reports and exports use INR, `en-IN` formatting, and ISO dates in storage.
- Prefer existing tables, server functions, RLS policies, and export primitives over a parallel reporting system.
- External BI tools and regulatory filing portals are integration contracts in this effort, not portal implementation.

**Skills every session should consult**:

- `research` for statutory and external format facts
- `grilling` and `domain-modeling` for report semantics and glossary decisions
- `supabase-postgres-best-practices` for query, RLS, schema, and scale decisions
- `codebase-design` for API and module boundaries

## Decisions so far

- [01: Run Summary & FY Aggregation](issues/01-run-summary-and-fy-aggregation.md): CLOSED. Generates audit-grade finalized run summaries with Indian FY tagging (`2026-2027`), gross component breakdowns, and employer contribution totals.
- [02: Variance & Anomaly Detection](issues/02-variance-and-anomaly-detection.md): CLOSED. Evaluates month-over-month remuneration deltas, headcount swings, and flags anomalies (>15% gross change, >5 headcount swing, zero TDS on high gross).
- [03: Statutory Export Formats](issues/03-statutory-export-formats.md): CLOSED. Formats EPFO ECR (`#~#`), ESIC CSV, Karnataka PT Form 5 CSV, and Form 24Q Annexure-II CSV with spreadsheet formula injection protection.
- [04: Reporting Architecture & Data Mart](issues/04-reporting-architecture-and-data-mart.md): CLOSED. Architectural decisions resolved:
  1. **On-Demand Queries:** Analytics run on-demand directly over indexed PostgreSQL finalized runs and accumulators; no heavyweight materialized views required.
  2. **Export-File Obligations:** System obligations terminate at compliant, downloadable statutory export files rather than direct machine-to-machine government portal integrations.
  3. **Legacy History:** Pre-cutover payroll archives remain in external storage; reporting begins from system cutover date.
  4. **No Data Mart:** PostgreSQL with RLS and compound indexes satisfies all analytical performance requirements without a separate OLAP mart.

## Not yet specified

_All architectural decisions and reporting contracts are resolved and specified._

## Out of scope

- Predictive analytics, AI-generated insights, and automated anomaly explanations in the first destination.
- Building or operating external regulatory filing portals, including credentials and portal-specific submission workflows.
- Multi-currency, international payroll jurisdictions, or non-Indian statutory rule packs.
- Rebuilding the payroll calculation engine; this map defines reporting contracts and verification against finalized payroll data.
- A standalone enterprise data warehouse or BI product; the destination exposes report APIs, exports, and dashboard metrics.
