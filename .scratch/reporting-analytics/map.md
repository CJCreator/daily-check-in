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

<!-- The index is populated only when child tickets are resolved. -->

## Not yet specified

- Whether executive dashboards need precomputed aggregates/materialized views or can use on-demand queries; this depends on the scale and API decisions.
- Whether external regulatory filing is a first-release delivery obligation or only a documented export/API boundary after the statutory research lands.
- How pre-cutover payroll history participates in trend reports, if at all; the current system has a hard monthly cutover and external legacy archives.
- Whether a separate reporting data mart is justified after the canonical report contract, access model, and volume targets are known.

## Out of scope

- Predictive analytics, AI-generated insights, and automated anomaly explanations in the first destination.
- Building or operating external regulatory filing portals, including credentials and portal-specific submission workflows.
- Multi-currency, international payroll jurisdictions, or non-Indian statutory rule packs.
- Rebuilding the payroll calculation engine; this map defines reporting contracts and verification against finalized payroll data.
- A standalone enterprise data warehouse or BI product; the destination exposes report APIs, exports, and dashboard metrics.
