# CheckInDaily: Finalized Swarm Multi-Agent Execution Plan

> **Superseded by `docs/swarm/`.** This file is kept as history only. Use the plans in `docs/swarm/` for current work.
> The split-shift design in this plan (several sessions in one day, with a "split" marker on the calendar) was dropped,
> because the app keeps one Work Session per day.

A fully finalized, decision-locked multi-agent swarm architecture to resolve all findings (**F-01** through **F-15**) and statutory enhancements (**E-01** through **E-06**). All architectural decisions, statutory rounding rules, and interaction patterns have been validated and incorporated.

---

## 1. Locked Decisions & Clarifications Summary

| Domain Area                      | Approved Specification                                                                                                                                                                              | Implementation Target                                                                                                                                            |
| :------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **F&F Single-Admin Protocol**    | **Automatic single-admin bypass**: If `activeHrAdminEmployees.length === 1`, permit self-confirmation with an immutable high-severity security audit event (`action: "fnf_single_admin_override"`). | [src/lib/fnf.functions.ts:944](file:///C:/Users/HP/Projects/daily-check-in/src/lib/fnf.functions.ts#L944)                                                        |
| **Statutory Gratuity Rounding**  | **Indian Legal Standard**: Completed service years round up to a full year if final year tenure is $\ge 6$ months ($\ge 182$ days); strictly truncate otherwise.                                    | [src/lib/fnf.ts:185](file:///C:/Users/HP/Projects/daily-check-in/src/lib/fnf.ts#L185)                                                                            |
| **Tax Regime Simulator**         | **Real-Time Interactive Calculator**: Side-by-side annual tax and monthly TDS projection comparing Section 115BAC (New Regime with ₹75k standard deduction) vs. Old Regime (80C, 80D, HRA).         | [src/features/tax/components/DeclarationForm.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/features/tax/components/DeclarationForm.tsx)                   |
| **Missed Punch Anomaly Rail**    | **Prominent Home Hero Banner**: Surface an urgent alert banner on `/home` if yesterday's session was auto-checked out, providing a 1-click trigger to open the Regularization dialog.               | [src/components/home/CockpitHome.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/components/home/CockpitHome.tsx)                                           |
| **Batch Approvals Conflicts**    | **Inline Itemized Deselection**: Modal lists flagged coverage conflicts with individual checkboxes, allowing approvers to uncheck conflicts and approve routine items in 1 click.                   | [src/features/approvals/components/BatchApproveDialog.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/features/approvals/components/BatchApproveDialog.tsx) |
| **Split-Shift Visualization**    | **Dual Status Glyph & Drawer**: `/mark` calendar cell displays primary code with a discrete split glyph; tapping opens the multi-session timeline drawer.                                           | [src/features/attendance/AttendanceCalendar.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/features/attendance/AttendanceCalendar.tsx)                     |
| **File Upload Security**         | **Server-Side Magic-Byte Sniffing**: Inspect header bytes (`%PDF-`, PNG, JPEG) with a strict 10MB ceiling before uploading to Supabase Storage.                                                     | [src/lib/documents.functions.ts](file:///C:/Users/HP/Projects/daily-check-in/src/lib/documents.functions.ts)                                                     |
| **Responsive Table Degradation** | **Hybrid Card List (< 1024px)**: Viewports below `lg` collapse 14-column tables into compact touch-friendly cards; desktop retains the full dense spreadsheet.                                      | [src/features/payroll/components/PayslipTable.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/features/payroll/components/PayslipTable.tsx)                 |

---

## 2. Swarm Architecture & Roster Topology

The execution topology employs a **Coordinator-Worker** model with strict **file-ownership boundaries** to eliminate code collisions, race conditions, and merge conflicts across parallel execution tracks.

```mermaid
graph TD
    COORD["Swarm Coordinator<br/>(Antigravity Main Agent)"]

    subgraph Phase1 ["Phase 1: Backend & Core Domain Engines"]
        W1["Worker 1: worker-fnf-lifecycle<br/>(F-01, F-02, F-03, E-05)"]
        W5["Worker 5: worker-tax-security<br/>(F-04, F-10, F-12, F-15, E-01)"]
    end

    subgraph Phase2 ["Phase 2: UI, Interaction & Accessibility"]
        W2["Worker 2: worker-design-tokens<br/>(F-06, F-09, F-11)"]
        W3["Worker 3: worker-timekeeping-ops<br/>(F-05, F-08, E-03, E-04)"]
        W4["Worker 4: worker-approvals-inbox<br/>(F-13, F-14)"]
    end

    subgraph Phase3 ["Phase 3: Integration & Quality Gate"]
        W6["Worker 6: worker-qa-verifier<br/>(Regression & Integrity Verification)"]
    end

    COORD --> W1
    COORD --> W5
    W1 --> W2
    W5 --> W3
    W5 --> W4
    W2 --> W6
    W3 --> W6
    W4 --> W6
```

---

## 3. Strict File Ownership Matrix

| Worker Agent                 | Primary Domain                       | Exclusive File Ownership                                                                                                                                                                                                            | Shared Read References                                                      |
| :--------------------------- | :----------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------- |
| **`worker-fnf-lifecycle`**   | Separation, F&F & Four-Eyes          | `src/lib/fnf.ts`<br/>`src/lib/fnf.server.ts`<br/>`src/lib/fnf.functions.ts`<br/>`src/features/offboarding/*`                                                                                                                        | `src/lib/data.ts`<br/>`src/lib/roles.ts`<br/>`src/lib/permissions.ts`       |
| **`worker-design-tokens`**   | Anti-Sprawl UX, Table Density        | `src/features/reports/ReportGrid.tsx`<br/>`src/features/payroll/components/RunHistory.tsx`<br/>`src/features/payroll/components/PayslipTable.tsx`<br/>`src/components/ui/stat-row.tsx`                                              | `CONTEXT.md`<br/>`src/styles.css`                                           |
| **`worker-timekeeping-ops`** | Home Cockpit, Sessions, Anomaly Rail | `src/components/home/CockpitHome.tsx`<br/>`src/features/home/*`<br/>`src/features/attendance/AttendanceCalendar.tsx`<br/>`src/features/attendance/SessionTimelinePanel.tsx`<br/>`src/lib/home-bootstrap.ts`                         | `src/lib/worktime.ts`<br/>`src/lib/attendance.ts`<br/>`src/lib/timezone.ts` |
| **`worker-approvals-inbox`** | Approval Dialogs, Batch Conflicts    | `src/features/approvals/components/BatchApproveDialog.tsx`<br/>`src/features/approvals/components/RejectDialog.tsx`<br/>`src/features/approvals/hooks/useApprovalsActions.ts`                                                       | `src/lib/approval.ts`<br/>`src/lib/approvals.functions.ts`                  |
| **`worker-tax-security`**    | Tax Simulator, MIME Sniffing, Vault  | `src/routes/_authenticated/tax-declaration.tsx`<br/>`src/features/tax/*`<br/>`src/lib/documents.functions.ts`<br/>`src/lib/reimbursements.functions.ts`<br/>`src/routes/_authenticated/my-payslips.tsx`<br/>`docs/PRODUCT-GUIDE.md` | `src/lib/tax.ts`<br/>`src/lib/payroll.ts`                                   |
| **`worker-qa-verifier`**     | Test Suites, Typecheck, Compliance   | `tests/unit/*`<br/>`tests/integration/*` (read & test runner only)                                                                                                                                                                  | Full repository (read-only audit)                                           |

---

## 4. Finalized Worker Assignment Briefs

### Worker 1: `worker-fnf-lifecycle`

- **Objective**: Implement single-admin F&F bypass, statutory gratuity 6-month rounding, alumni copy correction, and two-step preparation states.
- **Assigned Findings**: **F-01**, **F-02**, **F-03**, **E-05**.
- **Detailed Tasks**:
  1. _F-01 / E-05 (Single-Admin Bypass)_: In [src/lib/fnf.functions.ts](file:///C:/Users/HP/Projects/daily-check-in/src/lib/fnf.functions.ts#L944), query active `hr_admin` accounts. If `activeHrAdminCount === 1` and `settlement.prepared_by_user_id === actorUserId`, permit self-confirmation while logging audit action `"fnf_single_admin_override"`. If $> 1$ admin exists, enforce the four-eyes requirement.
  2. _Gratuity Rounding_: In [src/lib/fnf.ts](file:///C:/Users/HP/Projects/daily-check-in/src/lib/fnf.ts#L185), update `computeCompletedYears` so that residual days in the final year $\ge 182$ days round up to a full year ($N + 1$).
  3. _F-02 (Alumni Copy Fix)_: In [src/features/offboarding/ImpactDialog.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/features/offboarding/ImpactDialog.tsx#L105), update copy from _"Employee transitions to 'Settled & Archived'"_ to _"Employee transitions to Alumni Vault (90-day read-only access to payslips and relieving certificates)."_
  4. _F-03 (Two-Step Preparation Banner)_: In [src/features/offboarding/SettlementDialog.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/features/offboarding/SettlementDialog.tsx), dynamically label buttons:
     - Unprepared: Button reads `"Prepare Settlement for Review"`.
     - Prepared: Display banner _"Prepared by {preparer_name}. Pending confirmation."_ Button reads `"Confirm Final Settlement"`.
- **Verification**: `bun test tests/unit/fnf*.test.ts`.

---

### Worker 2: `worker-design-tokens`

- **Objective**: Purge in-page shadows, implement responsive management card layouts, and ensure strict toast verb matching.
- **Assigned Findings**: **F-06**, **F-09**, **F-11**.
- **Detailed Tasks**:
  1. _F-06 (Drop Shadow Purge)_: In [src/features/reports/ReportGrid.tsx:223](file:///C:/Users/HP/Projects/daily-check-in/src/features/reports/ReportGrid.tsx#L223) and [src/features/payroll/components/RunHistory.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/features/payroll/components/RunHistory.tsx), eliminate `shadow-xs` / `shadow-sm`, enforcing `shadow-none`.
  2. _F-09 (Responsive Table Degradation)_: In [src/features/payroll/components/PayslipTable.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/features/payroll/components/PayslipTable.tsx), retain the full 14-column spreadsheet on desktop (`lg:block`), but provide a stacked card-list on smaller screens (`lg:hidden`).
  3. _F-11 (Toast Symmetry)_: In [src/features/offboarding/InitiateOffboardingDialog.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/features/offboarding/InitiateOffboardingDialog.tsx), standardize toast to strictly match the action: `"Offboarding initiated"`.
- **Verification**: `bun run typecheck`.

---

### Worker 3: `worker-timekeeping-ops`

- **Objective**: Surface proactive unclosed punch alerts and render split-shift calendar glyphs.
- **Assigned Findings**: **F-05**, **F-08**, **E-03**, **E-04**.
- **Detailed Tasks**:
  1. _F-05 / E-03 (Home Anomaly Banner)_: In [src/components/home/CockpitHome.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/components/home/CockpitHome.tsx), check if yesterday has `auto_checked_out: true` and no correction pending. Render a high-visibility warning banner in the Home Hero:
     _"Incomplete punch yesterday: Your shift was auto-closed. Submit a regularization request before payroll cutoff to avoid Loss of Pay."_ with a 1-click trigger opening the Regularization dialog.
  2. _F-08 / E-04 (Split-Shift Calendar Marker)_: In [src/features/attendance/AttendanceCalendar.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/features/attendance/AttendanceCalendar.tsx), if a date has multiple sessions, render a discrete dual status glyph (`P • WFH` or dual indicator dots) that opens the Session Timeline on click.
- **Verification**: `bun test tests/unit/worktime*.test.ts`.

---

### Worker 4: `worker-approvals-inbox`

- **Objective**: Implement inline conflict item deselection and fix form accessibility bindings.
- **Assigned Findings**: **F-13**, **F-14**.
- **Detailed Tasks**:
  1. _F-14 (Inline Conflict Deselection)_: In [src/features/approvals/components/BatchApproveDialog.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/features/approvals/components/BatchApproveDialog.tsx), list flagged coverage conflicts with individual checkboxes so approvers can uncheck flagged rows inline and approve remaining routine items in 1 click.
  2. _F-13 (Accessibility Form Binding)_: In [src/features/approvals/components/RejectDialog.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/features/approvals/components/RejectDialog.tsx), bind `aria-describedby` on the mandatory reason `<textarea>` to the explanatory helper element.
- **Verification**: `bun test tests/unit/approvals*.test.ts`.

---

### Worker 5: `worker-tax-security`

- **Objective**: Build the live Tax Regime Simulator, enforce server-side magic-byte sniffing, and update documentation.
- **Assigned Findings**: **F-04**, **F-10**, **F-12**, **F-15**, **E-01**.
- **Detailed Tasks**:
  1. _F-04 / E-01 (Tax Regime Simulator)_: In [src/features/tax/components/DeclarationForm.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/features/tax/components/DeclarationForm.tsx), integrate `calculateProjectedMonthlyTds` from [src/lib/tax.ts](file:///C:/Users/HP/Projects/daily-check-in/src/lib/tax.ts). Render a live side-by-side comparison card displaying projected annual tax and monthly TDS variance under Section 115BAC (New Regime with ₹75k standard deduction) vs Old Regime.
  2. _F-10 (Server-Side Magic-Byte Sniffing)_: In [src/lib/documents.functions.ts](file:///C:/Users/HP/Projects/daily-check-in/src/lib/documents.functions.ts) and [src/lib/reimbursements.functions.ts](file:///C:/Users/HP/Projects/daily-check-in/src/lib/reimbursements.functions.ts), inspect header bytes (`%PDF-`, `\x89PNG`, `\xFF\xD8\xFF`) with a strict 10MB ceiling before uploading to Supabase Storage.
  3. _F-12 (Payslip Empty State)_: In [src/routes/_authenticated/my-payslips.tsx](file:///C:/Users/HP/Projects/daily-check-in/src/routes/_authenticated/my-payslips.tsx), add reassuring explanatory copy: _"Your payslips will appear here once HR finalizes and publishes the monthly payroll run."_
  4. _F-15 (Documentation Alignment)_: Update [docs/PRODUCT-GUIDE.md](file:///C:/Users/HP/Projects/daily-check-in/docs/PRODUCT-GUIDE.md) to document dynamic `CodeTreatmentMap` weighting.
- **Verification**: `bun test tests/unit/tax*.test.ts`.

---

### Worker 6: `worker-qa-verifier`

- **Objective**: Execute overall system verification, type checking, and mathematical invariant verification.
- **Detailed Tasks**:
  1. `bun run typecheck`: Confirm 0 TypeScript compilation errors.
  2. `bun test tests/unit`: Confirm 100% unit test pass rate.
  3. `bun test tests/unit/permissions-matrix.test.ts`: Verify 33-permission matrix parity.
  4. `bun run seed:verify`: Confirm 11-check database seed integrity.
  5. Deliver final verification sign-off report.

---

## 5. Acceptance Criteria & Quality Gates

1. **Zero Type Errors**: `tsc --noEmit` returns 0 errors.
2. **Mathematical Determinism**: All calculations match statutory formulas (Code on Wages, EPF Act, ESI Act, Payment of Gratuity Act 1972).
3. **Design System Conformance**: 1px hairlines, zero drop shadows (`shadow-none`) in-page, uniform 4px corner radiuses (`rounded-md`).
4. **WCAG 2.2 AA Compliance**: Universal focus rings (`focus-visible:ring-2`), accessible form descriptions, screen reader matrix integrity.
5. **Clean Git State**: No merge conflicts across workstreams.

---

## 6. How to Trigger the Swarm

All requirements and decision gates are locked. To start the autonomous multi-agent swarm, type `/swarm` or prompt:

> **"Start the swarm to execute this plan"**
