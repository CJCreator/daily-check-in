# 0020: Fixed domestic currency and locale standard

We locked currency to the Indian Rupee (INR, `₹`) with `en-IN` number formatting and `DD/MM/YYYY` date display as a deliberate single-tenant standard.

## Status

Accepted

## Context

We evaluated whether to make currency and date formatting configurable in organization settings.

1. Indian statutory payroll limits (EPFO wage ceiling, ESIC ₹21,000 gross threshold, state Professional Tax slabs, and Income Tax TDS) are legally defined in INR. The EPFO wage ceiling increased from ₹15,000 to ₹25,000 effective `2026-09-17` under notification S.O. 5109(E) (migration `0138_epf_ceiling_25000.sql`, `src/lib/epf-ceiling.ts`).
2. The operational timezone is fixed to `Asia/Kolkata` (IST) under ADR 0009 to avoid day-boundary shifts.
3. Multi-currency settings add symbol switching, exchange-rate risk, and rounding drift to immutable payslips without value for a domestic single-tenant deployment.

## Considered options

1. **Configurable multi-currency and locale engine.** Add `currency_code`, `currency_symbol`, `locale_format`, and `date_display_pattern` to `company_profile`. Rejected. It adds unnecessary complexity and rounding risk around INR statutory limits.
2. **Fixed domestic standard.**
   - Lock currency to INR (`₹`) with `en-IN` grouping (for example, `₹1,50,000.00`).
   - Display dates as `DD/MM/YYYY` or `16 Sep 2026`. Store dates in ISO `YYYY-MM-DD`.
   - Keep operational timestamps in `Asia/Kolkata` (IST).

## Consequences

- Every monetary value in the application, payslips, registers, and salary rules is in INR.
- Organization settings expose no currency or timezone controls, reducing configuration errors.
- Supporting foreign subsidiaries later would require a dedicated multi-currency architecture, not symbol replacement.

## Implementation status

- **Applied in:** application convention (no dedicated schema table). Statutory EPFO ceiling date logic is in migration `0138_epf_ceiling_25000.sql` and `src/lib/epf-ceiling.ts` (₹15,000 before `2026-09-17`, ₹25,000 from `2026-09-17`, calendar-day weighted blend for periods spanning that date).
