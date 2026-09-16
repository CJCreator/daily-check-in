# Fix attendance_codes RLS policy to HR only

Type: task
Status: resolved
Blocked by: none

## Question

How should the database migration be structured to revoke `manager` write access on `public.attendance_codes` and restrict it strictly to `hr_admin`, eliminating the legacy `is_admin()` policy gap?

## Answer

### Specification & Resolution

A new migration `0014_restrict_attendance_codes_to_hr.sql` will drop the legacy `0000` policy `"codes managed by admins"` which calls `public.is_admin()` and replace it with an `hr_admin`-only policy:

```sql
-- Migration 0014: Confine attendance_codes write privileges exclusively to hr_admin
DROP POLICY IF EXISTS "codes managed by admins" ON public.attendance_codes;

CREATE POLICY "codes managed by hr admin" ON public.attendance_codes
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'hr_admin'))
  WITH CHECK (public.has_role(auth.uid(), 'hr_admin'));
```

### Impact & Verification

- `SELECT` remains open to all authenticated users via `"codes readable by authenticated"` (`USING (true)`).
- `INSERT`, `UPDATE`, and `DELETE` on `attendance_codes` are completely blocked for `manager`, `team_lead`, and `employee` at the database RLS level, bringing database enforcement into 100% alignment with `CONTEXT.md` lines 238–239.
