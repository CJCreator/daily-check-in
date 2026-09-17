# Daily Check-In

Build a simple, clean attendance tracking web app. No AI features anywhere —

all logic should be plain, deterministic rules.

CORE CONCEPT

Employees mark their own daily attendance status. Admins see a live,

spreadsheet-style report across all employees. This is Phase 1 of a larger

system — keep the data model extensible for leave approvals and payroll later,

but only build the attendance + reporting features now.

USER ROLES (Phase 1)

- Employee: can mark their own attendance, view their own history

- Admin: can view/manage all employees' attendance, manage the code list

ATTENDANCE CODES (must be admin-editable, not hardcoded — seed with these)

- P = Present

- WO = Week Off

- PH = Paid Holiday

- CL = Casual Leave

- WFH = Work From Home

- LA = Late Arrival

- HCL = Half-day Comp Leave

- CCL = Casual Comp Leave

- OD = On Duty

Each code has: short label, display color, and a boolean "requires_approval"

(store this field now even though approval workflows aren't built yet).

SCREENS

1. "Mark Attendance" (Employee view)

   - Simple calendar/day picker for the current month

   - Tap a day, pick a status code from the code list, optional short note

   - Can edit or clear an entry for today or a past date

   - Shows their own month-to-date summary: present days, leaves taken, etc.

2. "Attendance Report" (Admin view)

   - Spreadsheet-style grid: employees as rows, days of the selected month as

     columns, each cell showing the color-coded status code

   - Summary columns per employee: Present Days, Paid Holidays, Week Offs,

     On Duty/WFH days, Comp-off Leave, Casual Leave, Late Arrivals,

     Total Payable Days (Present + Paid Holiday + Week Off + On Duty/WFH +

     Comp-off — this formula should live in one place so it's easy to change

     later)

   - Filter by month and by employee/team

   - Export current view to CSV

   - Should feel and read like a familiar spreadsheet, not a heavy dashboard

3. "Manage Codes" (Admin view)

   - Add/edit/remove attendance codes: label, color, requires_approval flag

   - Cannot delete a code that's already in use; can archive instead

4. "Employees" (Admin view)

   - Basic employee list: name, role (Employee/Admin), team (free text field

     for now — team-based hierarchy comes in a later phase)

   - Add/edit employee records

DATA MODEL (design tables for these; keep extensible for future phases)

- employees: id, name, email, role, team, join_date

- attendance_codes: id, short_code, label, color, requires_approval, archived

- attendance_entries: id, employee_id, date, code_id, note, created_at

DESIGN

- Clean, minimal, utility-first UI — think Google Sheets crossed with a

  modern SaaS settings page, not a flashy dashboard

- Color-coded cells for quick scanning, matching each code's assigned color

- Mobile-friendly for the "Mark Attendance" screen since employees will use

  it daily; the report screen can be desktop-optimized

AUTH

- Simple email/password login

- Role field determines whether user lands on Employee or Admin view

OUT OF SCOPE FOR THIS BUILD

- Leave approval workflows / hierarchy

- Salary calculation and payslip generation

- Notifications

(These come in later phases — just make sure the data model doesn't block them.)

This project was built with [Lovable](https://lovable.dev).

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/77d6f5af-b6dd-4689-8991-3cc7d2cd034d).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```

## Enterprise Demonstration & Seed Data

To populate the application with a realistic 26-member organization hierarchy, Indian-market salary structures, leave rules, and 2026 holiday calendars:

```sh
# Run the seed engine
bun run seed

# Run verification suite (11 automated integrity checks)
bun run seed:verify

# Rollback demo data safely
bun run seed:rollback
```

For complete documentation on credentials, personas, statutory salary breakdown, leave workflows, and guided demo walkthroughs, see [SEEDED-ONBOARDING-GUIDE.md](docs/SEEDED-ONBOARDING-GUIDE.md).
