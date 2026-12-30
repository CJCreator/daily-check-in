# 0012: Account security hygiene and session policies

We enforce a four-category password complexity rule (minimum 8 characters with uppercase, lowercase, digit, and special character), enforce MFA (AAL2) for HR and Admin users, and apply role-tiered idle session timeouts.

## Status

Accepted

## Context

Previously, password creation checked only `minLength={8}` on the client and sign-in ran no length check. Browser sessions also persisted indefinitely through automatic token refresh, leaving unattended privileged workstations exposed to unauthorized access to salaries and statutory IDs (PAN, UAN, and ESI).

## Considered options

1. **Length-only passphrase policy**: Require 12 or more characters without character classes. Rejected in favor of the standard four-category rule (uppercase, lowercase, digit, and special character).
2. **Global 30-minute idle timeout**: Log out every user after 30 minutes of inactivity. Rejected because employees marking daily check-ins would hit unnecessary sign-in prompts.
3. **Complexity rule, privileged MFA, and tiered idle timeouts**: Validate password complexity on setup and reset, require AAL2 MFA for HR and Admin, and apply idle timeouts scaled by role.

## Consequences

- `validatePasswordComplexity` lives in `src/lib/security.ts` and runs on password setup and reset in [src/routes/set-password.tsx](../../src/routes/set-password.tsx). It does not run in [src/routes/auth.tsx](../../src/routes/auth.tsx).
- MFA (AAL2) is enforced for HR and Admin accounts via `src/routes/mfa.tsx` (migration `0141`) with recovery backup codes (migration `0146`).
- `src/components/AppShell.tsx` and `src/lib/security.ts` enforce tiered idle timeouts: 30 minutes for HR and Admin, 60 minutes for Manager and Team Lead, and 8 hours for Employee.
