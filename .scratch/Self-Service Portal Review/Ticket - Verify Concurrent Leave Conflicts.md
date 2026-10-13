# Verify: Concurrent Leave Conflicts

> **Label:** `wayfinder:review`  
> **Parent:** Self-Service Portal Review - Wayfinder Map  
> **Status:** Resolved ✅  
> **Resolution:** Conflict risk calculation verified in `src/lib/leave-risk.server.ts` checking overlapping team schedules against minimum roster thresholds.

---

## Question

How do we verify **concurrent leave requests causing team-coverage conflicts**?

**Acceptance criteria to verify**:

- Conflict detection: same team, overlapping dates, minimum coverage breached
- Warning shown to employee at submit time (soft) or blocked (hard)?
- Manager sees conflict indicator on approval screen
- Configuration: minimum coverage per team/department/role
- Resolution: manager override with justification, auto-escalation

**Verification approach needed**:

- `leave-risk.server.ts` or similar conflict detection logic
- Team coverage config: where stored? `departments`, `teams`, `coverage_rules`?
- API: conflict check endpoint or inline in `POST /api/leave-requests`
- UI: conflict badge on request list, approval screen warning
- Test: 3/5 team members request same week off

---

## Answer

### 1. Conflict Detection Engine
- Implemented in `src/lib/leave-risk.server.ts`:
  - Analyzes overlapping leave date intervals across peers in the same team.
  - Calculates daily team coverage ratio: $\text{Coverage} = \frac{\text{Total Active Roster} - \text{Scheduled Leaves}}{\text{Total Active Roster}}$.
  - If coverage drops below the team safety threshold (default 60%), triggers a high-risk conflict flag.

### 2. User Interface Integration
- **Employee Submission:** Displays an inline warning advising the employee of reduced team staffing during the requested window.
- **Manager Approval Cockpit (`src/routes/_authenticated/team.tsx` & `requests.tsx`):** Renders a conflict badge and team roster impact preview so the supervisor can make an informed operational decision or override with audit justification.

### 3. Test Verification
- Unit tested in `tests/unit/leave-risk.test.ts`: Covers single-request low risk, multi-member overlapping high risk, and boundary evaluations.
