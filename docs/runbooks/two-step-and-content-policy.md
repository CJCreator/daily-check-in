# Two-step recovery and the browser security policy

Applies once the sign-in and access changes are live (branch `fix/sign-in-and-access`).

## Someone lost their authenticator app

| Situation                          | What to do                                                                                                                   |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| They have a backup code            | Use it on the two-step screen. It removes the old app and signs them out on every device.                                    |
| No backup code                     | Someone who can assign roles resets their two-step sign-in (never their own). This alone does not end sessions already open. |
| They are resetting a password      | The reset page asks for the 6-digit code. Without the app, use one of the two rows above first.                              |
| Nobody who can reset it can get in | Follow "Reset the authenticator in Supabase" in [admin-recovery.md](admin-recovery.md).                                      |

If the app warns that other devices could not be signed out, sign in again and choose **Sign out everywhere** from the menu.

## Something on a page is blocked

Live pages send a Content Security Policy (`src/lib/csp.ts`). The browser runs only the app's own scripts and connects only to the app, Supabase and Sentry. The development server only reports.

A blocked resource shows in the browser console as "violates the following Content Security Policy directive".

- To allow a new service, add its origin to the matching line in `src/lib/csp.ts` and update `tests/unit/content-security-policy.test.ts`.
- Do not add `'unsafe-inline'` or `*` to the script line.
- If live pages break, redeploy the previous version in Vercel, then fix the policy.
