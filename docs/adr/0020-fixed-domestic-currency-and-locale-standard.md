# 0020: Fixed Domestic Currency and Locale Standard

To prevent currency conversion rounding errors, maintain exact alignment with Indian statutory labor law ceilings (PF, ESI, PT), and eliminate needless multi-currency configuration overhead, we decided to lock currency strictly to the Indian Rupee (INR / ₹) with `en-IN` numeral clustering and standard `DD/MM/YYYY` date presentation as a deliberate single-tenant operational constraint.

## Status

Accepted

## Context

During the expansion of administrative self-service capabilities, whether currency and date formatting should be parameterized in organizational settings was evaluated.

1. All statutory payroll deduction mechanisms (EPFO ₹15,000 basic wage ceiling, ESIC ₹21,000 gross threshold, state-level Professional Tax slabs, and Income Tax TDS) are established under Indian statutory acts defined strictly in Indian Rupees (INR).
2. The operational timezone is already permanently standardized to `Asia/Kolkata` (IST) under ADR 0009 to prevent calendar day boundary shifts.
3. Multi-currency systems introduce currency symbol switching, exchange rate fluctuation risks, and decimal rounding discrepancies into immutable statutory payslip registers without delivering value to a domestic single-tenant deployment.

## Considered Options

1. **Fully Configurable Multi-Currency & Locale Engine**: Add `currency_code`, `currency_symbol`, `locale_format`, and `date_display_pattern` to `company_profile`. Rejected because dynamic currency abstractions introduce unnecessary complexity and potential floating-point rounding hazards across statutory deduction ceilings that are legally rooted in INR.
2. **Deliberately Fixed Domestic Standard (Locked Single-Tenant Domain)**:
   - Formally document currency as strictly Indian Rupee (INR / `₹`), with `en-IN` numbering format (lakhs/crores formatting e.g. `₹1,50,000.00`).
   - Standardize date displays on human-readable Indian / Commonwealth presentation (`DD/MM/YYYY` or `16 Sep 2026`) with ISO `YYYY-MM-DD` database storage.
   - Restrict operational timestamps strictly to `Asia/Kolkata` (IST).

## Consequences

- All financial amounts across the application, payslips, registers, and salary rules are guaranteed to represent Indian Rupees.
- No administrative configuration is required or exposed for currency or timezone, reducing configuration surface area and potential human error.
- Future multi-currency expansion, if ever required for foreign subsidiaries, would require a dedicated multi-currency conversion architecture rather than superficial cosmetic symbol replacement.

## Implementation status (2026-09-29)

- **Applied in:** migration none (an application convention, no schema). From-scratch replay of migrations 0000 to 0059 succeeds (`tests/integration/apply-migrations.test.ts`). Whether it is applied in production is confirmed only by `scripts/verify-production.sql`.
- **Verified by:** Nothing to apply in the database.
