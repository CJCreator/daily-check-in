## Question

Research: **Chain/approval engine configuration for leave requests and bank detail changes**

**What we need to know**:

- `chains` table schema: stages, approvers, delegation rules
- How manager delegation works: direct reports only? skip-level? temporary delegate?
- Bank detail change chain: which chain code? HR-only? multi-stage?
- Chain modification: runtime config vs code deployment
- Audit trail: `leave_request_events` pattern for all chain actions
- Integration with notifications: stage entry/exit triggers

**Deliverable**: Markdown research note at `.scratch/Self-Service Portal Review/chain-approval-research.md` with flow diagrams.

**Type**: research (AFK) — can run in parallel
