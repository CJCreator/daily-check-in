# HRIS Integration

> **Label:** `wayfinder:research`  
> **Parent:** Employee Master Data Spec - Wayfinder Map  
> **Status:** Closed ✅  
> **Resolution:** Delivered comprehensive analysis in [`.scratch/Employee master data/hris-integration-research.md`](hris-integration-research.md) selecting Keka as the Phase 1 target and specifying webhook/event schemas and vault patterns.

---

## Question

Investigate HRIS/onboarding system integration patterns for automated provisioning and de-provisioning:

**Research needed:**

- Common HRIS platforms in Indian market (Darwinbox, Keka, Zoho People, greytHR, PeopleStrong, SAP SuccessFactors, Workday)
- Webhook/event APIs they expose: employee.created, employee.updated, employee.terminated, employee.transferred
- Data payloads: which fields are provided, format, reliability
- Authentication: OAuth2, API keys, mutual TLS
- Sync patterns: real-time webhooks vs. scheduled batch pulls
- Conflict resolution: HRIS as source of truth vs. bidirectional sync
- De-provisioning: exit date propagation, access revocation triggers
- Error handling: retry, dead-letter, manual reconciliation UI
- Rate limits and pagination

**Deliverable:** Comparison matrix of top 3-5 HRIS platforms with integration complexity, webhook reliability, data completeness, and recommended approach for this codebase.
