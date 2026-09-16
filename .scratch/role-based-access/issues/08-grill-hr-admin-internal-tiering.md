# Grill HR/Admin internal tiering

Type: grilling
Status: resolved
Blocked by: 04

## Question

Does HR/Admin's "full access" need any internal tiering (e.g. an HR/Admin who shouldn't see salary vs. one who should) or is it genuinely flat org-wide?

## Answer

### Decision: Genuinely Flat HR/Admin (Option A)

1. **Unified Privilege Model**:
   - `hr_admin` remains a single, un-tiered role with org-wide full access to both people operations (directory, onboarding, attendance, policies) and compensation (base salary, salary rules, payroll runs, payslips, registers).
   - No sub-roles (such as `hr_generalist` vs `payroll_admin`) will be introduced.
2. **Access Model Boundary Locked**:
   - Any user granted `hr_admin` in `public.user_roles` is fully trusted across all administrative workspaces.
   - High-stakes safeguards (e.g. 2-step confirmation with `"PUBLISH"` requirement on payroll runs, and impact checklists on offboarding) provide friction against operational errors rather than role-based restrictions within HR.
