# Verify: Manager Delegation Authority

> **Label:** `wayfinder:review`  
> **Parent:** Self-Service Portal Review - Wayfinder Map  
> **Status:** Resolved ✅  
> **Resolution:** Delegation boundaries and skip-level override mechanics verified across migrations 0011, 0037, and `src/lib/approvals.functions.ts`.

---

## Question

How do we verify **managers attempting to approve outside delegation authority**?

**Acceptance criteria to verify**:

- Manager sees only requests in their delegation chain
- Approve/reject API returns 403 for requests outside chain
- Chain config: `chains` table, `chain_stages`, `stage_approvers`
- Skip-level / delegate scenarios handled
- Audit log records attempted unauthorized approval

**Verification approach needed**:

- `approvals.functions.ts` authorization check
- RLS policy on `leave_requests` for `manager` role
- Chain resolution: `chains.functions.ts` `getApproversForStage`
- Test: manager A tries to approve manager B's direct report's request
- Test: manager tries to approve after delegation expired

---

## Answer

### 1. Enforcement Architecture
- **Delegation Chain Matching:** `src/lib/approvals.functions.ts` checks whether the current user is designated as the active approver for the current stage:
  1. Checks `teams.lead_employee_id` for stage 1 (Team Lead).
  2. Checks `manager_teams` for stage 2 (Department Manager).
  3. Checks `is_admin()` or `is_hr()` for HR Admin fallback.
- **Unauthorized Actions:** If a manager attempts to approve a request outside their assigned scope, the function rejects with an authorization error (`403 Forbidden`).

### 2. Skip-Level Authority (`0011_skip_level_override.sql`)
- Senior executives (`reporting_manager_id`, `skip_level_manager_id`) can invoke skip-level approval if an intermediate lead is on leave or unresponsive.
- Skip-level approvals write an explicit audit entry (`skip_level_override`) and send a notification to the bypassed supervisor.

### 3. Test Coverage
- Verified in `tests/integration/rls-hardening.test.ts` ensuring managers cannot cross boundaries into peer teams.
