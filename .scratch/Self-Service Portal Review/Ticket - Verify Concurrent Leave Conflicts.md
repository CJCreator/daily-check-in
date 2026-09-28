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
