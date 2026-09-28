## Question

Research: **Supabase RLS best practices for multi-tenant HRIS with employee/manager/HR roles**

**What we need to know**:

- Recommended RLS patterns for hierarchical access (employee → manager → HR → admin)
- Performance implications of complex policies with joins
- `auth.uid()` vs `auth.jwt()` claims for role checks
- Policy debugging tools (Supabase dashboard, `EXPLAIN ANALYZE`)
- Migration strategy for policy changes (zero-downtime)
- Column-level security vs view-based masking for PII

**Deliverable**: Markdown research note at `.scratch/Self-Service Portal Review/rls-research.md` with findings and recommendations for this codebase.

**Type**: research (AFK) — can run in parallel
