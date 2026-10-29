# 05 — Navigation shell and hubs

**What to build:** The new information architecture: five daily destinations, a single Manage launcher with
four hubs, a mobile bottom bar, a corrected desktop breakpoint, and redirects for every legacy route.

**Blocked by:** None — can start immediately.

**Status:** resolved

**Slice:** Foundation

- [x] Primary navigation shows Home, Attendance, Requests, Approvals where applicable, and Payslips.
- [x] Manage opens People, Payroll, Policies, and Settings, each with a compact landing page containing search,
      one primary action, grouped links, and recent items.
- [x] Hub pages are navigation surfaces, not dashboards.
- [x] Mobile uses a five-item bottom bar; desktop navigation starts at 1024px without header wrapping.
- [x] Holidays leaves primary navigation, appears under Policies for HR, and is linked from Attendance.
- [x] Every legacy URL redirects to its new destination without a 404 or permission change.
- [x] Active states, keyboard order, focus visibility, and dark mode pass accessibility checks.

## Resolution

- In `src/lib/nav.ts`, implemented `getPrimaryNav(roles, opts)` for the 5 primary daily destinations: Home (`/home`), Attendance (`/mark`), Requests (`/requests`), Approvals (`/approvals` for eligible roles/skip-level managers), and Payslips (`/my-payslips`).
- Implemented `getManageHubs(roles)` providing four structured hubs (People, Payroll, Policies, Settings) with primary actions and grouped direct links.
- Removed Holidays from primary navigation; positioned under Policies for HR/management and directly linked via an accessible action in Attendance (`/mark`).
- Updated `src/components/AppShell.tsx`:
  - Adjusted desktop navigation breakpoint to `1024px` (`lg:`) eliminating header wrapping.
  - Added "Manage" dropdown launcher containing the 4 navigation hubs for managers and HR.
  - Built fixed 5-item bottom bar on mobile (`lg:hidden`) for rapid single-tap navigation with bottom padding (`pb-20 lg:pb-6`) on main content.
  - Retained accessible drawer with Escape-to-close and focus trapping.
- Added `LEGACY_REDIRECTS` in `src/lib/nav.ts` and wired into `src/routes/_authenticated/route.tsx` ensuring legacy routes (`/dashboard`, `/attendance`, `/leave`, `/payroll`, `/settings`) redirect cleanly to their canonical destinations without 404s.
