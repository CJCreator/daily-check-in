# HRIS Test Access Provisioning

> **Label:** `wayfinder:task`  
> **Parent:** Employee Master Data Spec - Wayfinder Map  
> **Status:** Open

---

## Question

Provision test/sandbox access to target HRIS platform(s) for integration development:

**Tasks:**

1. Identify which HRIS platform(s) to integrate with first (based on HRIS Integration research ticket)
2. Request sandbox/developer accounts from vendor(s)
3. Configure webhook endpoints for: employee.created, employee.updated, employee.terminated, employee.transferred
4. Document: API base URL, auth credentials (store in Supabase Vault), webhook secret, rate limits
5. Test each event type with sample payloads; capture examples
6. Verify data completeness: which fields from Employee Table Schema are available via API

**Deliverable:**

- Connection config documented in `.scratch/hris-integration-config.md` (credentials in Vault, not in file)
- Sample webhook payloads for each event type saved as JSON fixtures
- Field mapping table: HRIS field → Employee Master Data field
- Gaps identified where HRIS doesn't provide required fields

**Assignee:** Human (HITL) — requires Keka vendor portal coordination and API sandbox credential provisioning into Supabase Vault  
**Blocked by:** None (Target identified as Keka in `hris-integration-research.md`; ready for human admin action)  
**Status Note:** Handed off to Human Administrator per Stage 1 runbook.
