# Issue 03: Statutory Export Formats

> **Label:** `wayfinder:task`  
> **Parent:** Payroll Reporting & Analytics - Wayfinder Map  
> **Status:** Closed ✅  
> **Decision:** Implemented EPFO ECR text format (`#~#`), ESIC Return CSV, Karnataka PT Form 5 CSV, and Form 24Q Annexure-II CSV in `src/lib/payroll-reports.ts` with CSV formula injection sanitization.

---

## Context & Objectives

Indian payroll compliance requires periodic generation of standard file formats for statutory submissions:
1. **EPFO Electronic Challan cum Return (ECR):**
   - Delimited text file format using `#~#` separator.
   - Requires Member UAN, Member Name (uppercase, delimiters stripped), Gross Wages, EPF Wages, EPS Wages, EDLI Wages, EE Share (12%), EPS Share (8.33%), ER Share (3.67%), NCP Days, and Refund of Advances.
2. **ESIC Monthly Return:**
   - Comma-Separated Values (CSV) with 17-digit IP Number, IP Name, Paid Days, Total Monthly Wages, Employee Contribution (0.75%), Employer Contribution (3.25%), and Zero-Day Reason.
3. **State Professional Tax (PT) Form 5:**
   - Summary CSV itemizing headcount and tax collected by wage slab with a mandatory summary row.
4. **Income Tax Section 192 Form 24Q Annexure-II:**
   - Quarterly TDS return CSV listing PAN, Employee Name, Gross Salary, Section 16 Deductions, Chapter VI-A Deductions, Taxable Income, and TDS Deducted.
5. **Security Standard:**
   - All CSV fields MUST be sanitized using `sanitizeCsvField` from `@/lib/payout` to eliminate spreadsheet formula injection (`=`, `+`, `-`, `@`).

---

## Technical Implementation & Verification

- **Module:** `src/lib/payroll-reports.ts`
- **Functions:** `generateEpfEcrFile`, `generateEsicReturnCsv`, `generatePtReturnCsv`, `generateForm24QCsv`.
- **Server Wrappers:** `exportEpfEcrFn`, `exportEsicReturnFn`, `exportPtReturnFn`, `exportForm24QFn` in `src/lib/payroll-reports.functions.ts`.
- **Test Coverage:** `tests/unit/payroll-reports.test.ts` verifying exact line counts, field ordering, delimiter escaping, and formula injection neutralization.
