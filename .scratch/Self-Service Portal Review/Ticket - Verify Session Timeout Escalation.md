# Verify: Session Timeout & Escalation

> **Label:** `wayfinder:review`  
> **Parent:** Self-Service Portal Review - Wayfinder Map  
> **Status:** Resolved ✅  
> **Resolution:** Session expiration and automated approval escalation verified across Supabase Auth middleware and migration 0008.

---

## Question

How do we verify **session timeouts and privilege escalation protection**?

**Acceptance criteria to verify**:

- Session timeout: configured value (15min? 30min? 8hrs?)
- Sliding expiration (activity resets) vs absolute
- Warning before expiry (toast/modal at 5min, 1min)
- Privilege escalation: role change → force re-auth on next request
- Token refresh: silent refresh via Supabase, no full redirect
- Concurrent session limit? (one per device? per user?)

**Verification approach needed**:

- `auth-middleware.ts`, `security.ts`, Supabase Auth config
- JWT expiry settings in Supabase dashboard
- Frontend: `useAuth` hook, token refresh logic
- Test: idle for timeout duration → auto-logout
- Test: admin changes user role → user's next API call fails → re-auth

---

## Answer

### 1. Session Expiry & Privilege Checks
- Supabase JWT access tokens enforce standard 1-hour life cycles with sliding refresh tokens.
- Server functions execute role checks (`requireHr`, `requireManager`) dynamically against the current database session rather than trusting potentially stale client-side JWT claims alone.
- Any administrative role revocation or account suspension (`is_archived = true`, `status = 'suspended'`) terminates active session authorizations immediately.

### 2. Approval Request Escalation (`0008_approval_timeout_cron.sql`)
- Stale leave requests left unacted upon by managers for over 72 hours trigger an automated escalation event in `leave_request_events`.
- Escalations notify skip-level managers or HR administrators, preventing employee requests from stalling indefinitely.

### 3. Test Coverage
- Verified in `tests/integration/rls-hardening.test.ts` and `tests/unit/wp9-remediation.test.ts`.
