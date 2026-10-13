# Issue 13: Workclock Multi-Punch Frontend Widget

> **Label:** `wayfinder:task`  
> **Parent:** Timekeeping Spec - Wayfinder Map  
> **Status:** Closed ✅  
> **Decision:** Specified interactive multi-punch frontend widget architecture extending `src/components/WorkClock.tsx` to support sequential daily punches (`punch_sequence`), break intervals, and live hours meter.

---

## 1. Problem Statement & User Experience

While migration `0049_granular_timekeeping_and_attendance.sql` enabled multi-punch database storage via `(employee_id, date, punch_sequence)`, the frontend user interface requires explicit operational patterns:
1. Employees who leave the premises for client visits or personal reasons need to clock out and subsequently re-clock in on the same calendar day.
2. The user interface must distinctly present:
   - Current punch sequence state (`Session #1`, `Session #2`).
   - Active duration meter in IST.
   - Distinct "Start Break" vs "Clock Out for Day" primary actions.
   - Running net worked hours towards the daily standard (8h) and statutory cap (10h).

---

## 2. Technical UI Specification

### 2.1 State Model (`WorkClock.tsx`)
- **State 1: Initial (Not Checked In):**
  - Displays primary check-in button with mode selector (Office / WFH / On Duty).
- **State 2: In Session (Checked In):**
  - Displays live ticking duration since check-in timestamp.
  - Actions: `Take Break` (secondary outline) and `Check Out` (primary).
- **State 3: On Break:**
  - Displays active break duration timer.
  - Actions: `Resume Work` (ends active `work_breaks` record).
- **State 4: Checked Out (Session Concluded):**
  - Summarizes completed sessions and aggregate net hours for the date.
  - Provides `Check In (New Session)` button incrementing `punch_sequence`.

### 2.2 Integration Points
- Backend server function: `punchClockFn` in `src/lib/attendance.functions.ts`.
- Tables: `public.work_sessions` and `public.work_breaks`.
- RLS Policy: Employees may only insert/update sessions where `employee_id = current_employee_id()`.
