# 0012: Account Security Hygiene and Session Policies

To safeguard sensitive employee compensation data and personally identifiable statutory numbers (PAN, UAN), we decided to enforce a strict password complexity baseline (minimum 8 characters with uppercase, lowercase, number, and special character) across client and server, and enforce an automatic 30-minute idle session timeout on privileged HR/Admin sessions.

## Status

Accepted

## Context

The system previously had no password complexity enforcement beyond a client-side `minLength={8}` on password creation and zero length checks on sign-in. Furthermore, authentication sessions persisted indefinitely in browser local storage via automated token refreshing. Unattended workstations with administrative sessions open presented a severe exposure risk for employee salaries, tax deductions, and personal identification numbers.

## Considered Options

1. **Length-only password policy (Passphrase)**: Require 12+ characters without character set requirements. Rejected in favor of the standard enterprise four-category complexity rule (upper, lower, digit, symbol) familiar to corporate users.
2. **Global 30-minute timeout for all users**: Log out all employees after 30 minutes of inactivity. Rejected because daily workers marking check-ins or checking personal calendars would experience unnecessary authentication friction.
3. **Targeted Security: Strict Complexity + Privileged Inactivity Timeout**: Enforce the complexity policy globally on password setup/reset, and attach an idle activity listener that logs out `hr_admin` users after 30 minutes of inactivity. Multi-factor authentication (MFA) is deferred to the full production rollout.

## Consequences

- [`src/routes/set-password.tsx`](file:///C:/Users/HP/OneDrive/Desktop/Projects/KIRO/checkindaily/daily-check-in/src/routes/set-password.tsx) and [`src/routes/auth.tsx`](file:///C:/Users/HP/OneDrive/Desktop/Projects/KIRO/checkindaily/daily-check-in/src/routes/auth.tsx) validate password complexity regex before submission.
- Privileged routes and layouts check for user interaction and trigger session sign-out after 30 minutes without mouse or keyboard input.
- MFA remains an optional architectural enhancement for post-pilot expansion.
