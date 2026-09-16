# Grill Team Lead scope boundaries under prominent Home screens

Type: grilling
Status: resolved
Blocked by: 01

## Question

Team Lead finalization stays allowed (already decided). Should Team Lead's scope extend any further than attendance edits + leave approvals + the skip-level path, now that a visual redesign pass is planned that gives roles more prominent Home screens? Confirm nothing broader is implied by that prominence.

## Answer

### Decision: Pure Operational Scope (Option A)

1. **Scope Confined Strictly to Operations**:
   - Team Lead scope is strictly confined to attendance record verification/edits, leave request approvals, and the skip-level path for their single assigned team.
   - The prominent Home screen redesign provides operational efficiency (1-tap check-in hero, inline team roster, quick approvals) but implies **zero broader administrative authority**.
2. **Compensation Write Access Revocation**:
   - The legacy capability in `src/lib/bulk-salaries.functions.ts` (`salaryScope`) that permitted Team Leads to upload/update base salaries for direct team members via `/employees/bulk-salaries` is declared an unauthorized leak and must be **revoked**.
   - All compensation and base salary management is strictly and exclusively restricted to `hr_admin`.
3. **No Directory or Profile Write Access**:
   - Team Leads retain read access to their direct reports in `/employees`, but hold zero rights to create, edit, or offboard employee profiles.
