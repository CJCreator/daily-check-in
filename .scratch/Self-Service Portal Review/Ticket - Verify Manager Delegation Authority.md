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
