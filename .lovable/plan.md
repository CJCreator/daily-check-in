# Attendance Tracker — Phase 1

A clean, spreadsheet-style attendance app: employees mark their own days, admins see and export a live monthly grid.

## What gets built

**Login**
Email + password sign-in. After signing in, an employee lands on Mark Attendance; an admin lands on the Attendance Report.

**1. Mark Attendance (employee, mobile-friendly)**
- Month calendar for the current month, with arrows to look at earlier months
- Tap a day, pick a status code from a colour-coded list, add an optional short note
- Edit or clear today or any past day; future days are not markable
- Month-to-date summary strip: present days, leaves taken, payable days

**2. Attendance Report (admin, desktop-optimised)**
- Grid: employees down the left, days of the month across the top, each cell showing the colour-coded code
- Sticky first column and header row so it scrolls like a spreadsheet
- Summary columns per employee: Present Days, Paid Holidays, Week Offs, On Duty/WFH, Comp-off Leave, Casual Leave, Late Arrivals, Total Payable Days
- Filters: month picker, employee search, team filter
- Export the current view to CSV
- Admin can click any cell to set or clear that employee's code

**3. Manage Codes (admin)**
- Add, edit, archive codes: short code, label, colour, requires-approval flag
- A code already used in an entry cannot be deleted — only archived (archived codes stop appearing in pickers but still render in history)

**4. Employees (admin)**
- List with name, email, role, team, join date
- Add and edit employee records

## Data

Three tables, kept extensible for later leave-approval and payroll phases:

- `employees` — id, user_id, name, email, role (employee/admin), team, join_date
- `attendance_codes` — id, short_code, label, color, requires_approval, archived
- `attendance_entries` — id, employee_id, date, code_id, note, created_at, updated_at; one entry per employee per date

Seeded codes: P, WO, PH, CL, WFH, LA, HCL, CCL, OD, with sensible colours and `requires_approval` set on the leave-type codes.

## Technical notes

- Backend: Lovable Cloud (Postgres + email/password auth). Roles live in a separate `user_roles` table with a `has_role()` security-definer function; the employee record carries a display role only. Row-level security: employees read/write only their own entries, admins read and write all; codes readable by all signed-in users, writable by admins only.
- Payable-days formula lives in a single shared module (`src/lib/attendance-summary.ts`) alongside the code-category mapping, so the rule can be changed in one place.
- Code categories (which short codes count as "payable", "leave", etc.) are derived from a single map keyed by short_code, so admin-added codes fall back to an uncategorised bucket rather than breaking the summary.
- Reads use route loaders priming TanStack Query; the report grid fetches one month of entries per query and pivots client-side.
- CSV export is generated in the browser from the same pivoted data the grid shows.
- Routes: `/auth`, `/` (role-based redirect), `/_authenticated/mark`, `/_authenticated/report`, `/_authenticated/codes`, `/_authenticated/employees`.

## Design

Utility-first and quiet: neutral greys, one restrained accent, compact type, thin borders. Colour lives only in the status cells and code chips. No gradients, no dashboard cards.

## Out of scope

Leave approvals, payroll, notifications — the schema leaves room for all three.
