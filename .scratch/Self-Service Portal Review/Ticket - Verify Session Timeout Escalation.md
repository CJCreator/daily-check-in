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
