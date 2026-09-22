# Revoke Team Lead bulk salary access

Type: task
Status: resolved
Blocked by: none

## Question

How should `src/lib/bulk-salaries.functions.ts` (`salaryScope`) and the route `/employees/bulk-salaries` be updated to completely revoke Team Lead salary write access, locking bulk salary uploads exclusively to `hr_admin`?

## Answer

### Specification & Resolution

1. **Server Function Authorization (`src/lib/bulk-salaries.functions.ts`)**:
   - Update `salaryScope(supabase, userId)`:
     ```ts
     async function salaryScope(
       supabase: SupabaseClient,
       userId: string,
     ): Promise<Scope> {
       const isHr = await hasRole(supabase, userId, "hr_admin");
       if (!isHr) {
         throw new Error("Only HR / Admin can upload or adjust base salaries.");
       }
       return { isHr: true, allowedTeamIds: null };
     }
     ```
   - Remove Team Lead querying logic and remove `isLead` handling from `validateSalaryBatch` and `commitSalaryBatch`.
2. **UI Access Gating (`src/routes/_authenticated/employees_.bulk-salaries.tsx`)**:
   - Update route guard from `if (!isHr && !isLead)` to `if (!isHr) return <AppShell>...Access Denied...</AppShell>`.
   - Remove the `"You can only set amounts for people on the team you lead"` banner.
3. **Navigation Link Removal**:
   - In `src/routes/_authenticated/employees.tsx` (line 247), change `{isHr || isLead ? <Link to="/employees/bulk-salaries">... : null}` to `{isHr ? <Link to="/employees/bulk-salaries">... : null}` so the link is hidden from Team Leads.
