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
