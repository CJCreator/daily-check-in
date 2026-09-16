# Attendance Tracker — Phase 1

A clean, spreadsheet-style attendance app: everyone marks their own days, leads and managers oversee their teams, HR/Admin runs the whole thing.

## Roles and access

| Role      | Mark own attendance | Report scope           | Edit others' entries    | Manage codes & employees |
| --------- | ------------------- | ---------------------- | ----------------------- | ------------------------ |
| Employee  | Yes                 | Own history only       | No                      | No                       |
| Team Lead | Yes                 | Their own team         | Yes, within their team  | No                       |
| Manager   | Yes                 | Teams assigned to them | Yes, within those teams | Yes                      |
| HR/Admin  | Yes                 | All employees          | Yes, everyone           | Yes                      |

Sign-in is email + password. After login everyone lands on Mark Attendance; leads, managers and HR/Admin also see Report, and managers/HR see Codes and Employees.

## What gets built

**1. Mark Attendance (everyone, mobile-friendly)**

- Month calendar with arrows to move between months
- Tap a day, pick a colour-coded status code, add an optional short note
- Edit or clear today or any past day; future days are not markable
- Month-to-date summary strip: present days, leaves taken, payable days

**2. Attendance Report (lead / manager / HR, desktop-optimised)**

- Grid: employees down the left, days of the month across the top, each cell showing the colour-coded code
- Sticky first column and header row so it scrolls like a spreadsheet
- Summary columns per employee: Present Days, Paid Holidays, Week Offs, On Duty/WFH, Comp-off Leave, Casual Leave, Late Arrivals, Total Payable Days
- Filters: month picker, team filter, employee search — the team list only ever shows teams the signed-in person is allowed to see
- Click a cell to set or clear a code for anyone in scope
- Export the current view to CSV

**3. Manage Codes (manager / HR)**

- Add, edit, archive codes: short code, label, colour, requires-approval flag
- A code already used in an entry cannot be deleted — only archived (archived codes stop appearing in pickers but still render in history)

**4. Employees & Teams (manager / HR)**

- Employee list with name, email, role, team, join date; add and edit records
- Teams list: team name and assigned lead; managers are linked to the teams they oversee

## Data

Kept extensible for later leave-approval and payroll phases:

- `teams` — id, name, lead_employee_id
- `employees` — id, user_id, name, email, team_id, join_date
- `user_roles` — user_id, role (employee / team_lead / manager / hr_admin)
- `manager_teams` — manager employee ↔ team, so a manager can cover several teams
- `attendance_codes` — id, short_code, label, color, requires_approval, archived
- `attendance_entries` — id, employee_id, date, code_id, note, created_at, updated_at; one entry per employee per date

Seeded codes: P, WO, PH, CL, WFH, LA, HCL, CCL, OD, with sensible colours and `requires_approval` set on the leave-type codes.

## Technical notes

- Backend: Lovable Cloud (Postgres + email/password auth).
- Roles live in a dedicated `user_roles` table, never on the employee row, read through a `has_role()` security-definer function. A second security-definer helper, `can_view_employee(viewer, target)`, resolves scope: self, lead-of-their-team, manager-of-that-team, or hr_admin.
- Row-level security on `attendance_entries` uses that helper for both read and write, so scope is enforced in the database, not just the UI. Codes readable by all signed-in users, writable by manager/hr_admin. Every new public table ships with explicit GRANTs.
- Payable-days formula and the code-category mapping live in a single shared module (`src/lib/attendance-summary.ts`) so the rule changes in one place. Categories are keyed by short_code with an uncategorised fallback, so admin-added codes never break the summary.
- Reads use route loaders priming TanStack Query; the report fetches one month of entries per query and pivots client-side. CSV export is generated in the browser from that same pivoted data.
- Routes: `/auth`, `/` (role-based redirect), `/_authenticated/mark`, `/_authenticated/report`, `/_authenticated/codes`, `/_authenticated/employees`.

## Design

Utility-first and quiet: neutral greys, one restrained accent, compact type, thin borders. Colour lives only in the status cells and code chips. No gradients, no dashboard cards.

## Out of scope

Leave approvals, payroll, notifications — the schema leaves room for all three.
