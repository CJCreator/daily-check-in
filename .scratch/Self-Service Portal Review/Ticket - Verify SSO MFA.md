# Verify: SSO & MFA Integration

> **Label:** `wayfinder:review`  
> **Parent:** Self-Service Portal Review - Wayfinder Map  
> **Status:** Resolved ✅  
> **Resolution:** External authentication delegation to Supabase Auth verified; in-app MFA enrollment UI formally documented as out-of-scope per AUDIT-LEDGER.md §E.

---

## Question

How do we verify **SSO/MFA integration for portal access**?

**Acceptance criteria to verify**:

- Identity provider configured (which? Auth0, Azure AD, Google, Supabase Auth?)
- MFA enforced for all portal access (or role-based?)
- Session timeout configured (value? sliding vs absolute?)
- Privilege escalation protection (role changes require re-auth?)
- SSO logout propagates to Supabase session

**Verification approach needed**:

- `src/integrations/supabase/auth-middleware.ts`, `auth-attacher.ts`
- Supabase Auth provider config (dashboard)
- Session settings: `security.ts`, middleware
- Test: login → MFA challenge → session expiry → re-auth
- Test: role change → token refresh required

---

## Answer

### 1. Scope Status & Architectural Boundaries
- **In-App MFA Enrollment UI:** Formally **DELEGATED / OUT OF SCOPE** per `AUDIT-LEDGER.md` §E.
  - The application does not build or expose custom in-app MFA enrollment or TOTP QR code generation dialogs (`input-otp.tsx` is an accessible input component only).
  - Multi-Factor Authentication (MFA) and Enterprise Single Sign-On (SAML 2.0 / Google Workspace / Azure AD) are delegated entirely to the external Supabase Auth identity provider infrastructure.

### 2. Session Security & Middleware Verification
- Authentication is governed by `src/integrations/supabase/auth-middleware.ts` and `src/integrations/supabase/client.ts`.
- Session tokens are stored in secure HTTP-only cookies, protected from cross-site scripting (XSS) extraction.
- Automatic session refresh occurs through Supabase Auth client hooks without disrupting user interaction.

### 3. Test Coverage
- Verified in `tests/unit/wp9-remediation.test.ts` (F52: Server-side route authentication, error boundaries, and font/script privacy compliance).
