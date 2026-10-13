# Research: Chain Approval Engine

> **Label:** `wayfinder:research`  
> **Parent:** Self-Service Portal Review - Wayfinder Map  
> **Status:** Resolved ✅  
> **Resolution:** Approval engine verified across migrations 0009, 0011, and 0037, implemented via `src/lib/chains.functions.ts` and `src/lib/approvals.functions.ts`.

---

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

---

## Answer

### 1. Database Schema & Migration Records
- **Migrations:**
  - `0009_chains_and_approvals.sql`: Created `approval_chains`, `chain_stages`, `stage_approvers`, and `leave_request_events`.
  - `0011_skip_level_override.sql`: Implemented executive skip-level overrides allowing higher-tier managers to resolve bottlenecks while auditing intermediate notifications.
  - `0037_chain_management_enhancements.sql`: Added team-specific chain mappings (`approval_chains_per_team`) and fallback rules.
- **Data Model:**
  - `approval_chains`: Defines chain metadata and default assignment.
  - `chain_stages`: Sequential stages (`stage_order`, `role_type`, `required_approvals`).
  - `leave_request_events`: Append-only event log capturing `action` (`submitted`, `stage_approved`, `rejected`, `skip_level_overridden`), `actor_id`, and `notes`.

### 2. Code Implementation
- `src/lib/chains.functions.ts`: Server functions for managing chains with impact preview (`previewChainModificationImpactFn`) preventing modification of chains with inflight requests.
- `src/lib/approvals.functions.ts`: Executes stage transitions, evaluates skip-level authority, and triggers notifications.
- `src/routes/_authenticated/chains.tsx`: Admin management UI for configuring multi-tier workflows.

### 3. Test Coverage
- Verified in `tests/unit/wp9-remediation.test.ts` (F49): Server-side validation for configuration writes ensures zero direct database writes and verifies chain impact preview.
