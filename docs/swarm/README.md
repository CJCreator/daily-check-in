# Remediation waves (end-to-end review, 2026-11-30)

Every decision behind these plans was made by the owner in the review session.
Terms follow `CONTEXT.md`, which was updated during that session.

Run one wave at a time, in order. Each wave is a separate branch, and the owner says yes before it merges to `main`.

| Wave | File | Theme | Branch |
|---|---|---|---|
| 0 | (built outside the swarm) | Urgent: leave approval conflict target, leave-to-LWP authority hole, February accrual | `fix/urgent-leave-bugs` |
| 1 | `wave-1-security.md` | Security and data guards, database tests in CI | `wave/1-security` |
| 2 | `wave-2-payroll.md` | Payroll money-out and statutory calculations | `wave/2-payroll` |
| 3 | `wave-3-tax.md` | Income tax, filings, salary revisions | `wave/3-tax` |
| 4 | `wave-4-exits.md` | Exits, F&F, rehire | `wave/4-exits` |
| 5 | `wave-5-attendance.md` | Attendance and leave rules | `wave/5-attendance` |
| 6 | `wave-6-ops.md` | Reimbursements, jobs, backups, sign-in, privacy, docs | `wave/6-ops` |
| 7 | `wave-7-frontend.md` | Navigation, phone, forms, accessibility | `wave/7-frontend` |

## Start a wave

Swarm runs helpers in parallel only in a folder with no uncommitted changes. This folder keeps uncommitted `.scratch/` deletions on purpose, so run each wave from a separate clean working copy of the same repository:

1. Merge the previous wave first, or branch from it.
2. Create the clean copy:
   `git worktree add ../daily-check-in-wave1 -b wave/1-security <previous wave branch>`
3. Open Claude Code in `../daily-check-in-wave1`.
4. Copy `.env` across if any checks need it.
5. Type `/swarm-orchestrator:swarm docs/swarm/wave-1-security.md`.
6. Say "authors may commit" once. Commits stay on the swarm's own branches; nothing reaches `main` without your yes.

Before wave 1, run the whole-plan check once on a clean tree, to get a baseline.

## Build first, test at the end (owner decision, 2026-12-01)

Wave 1, the clean-up and wave 2 items 1–3 were built and verified item by item. Per-item verification was too slow, so from wave 2 item 4 onwards:

- **Build phase.** Each item gets one builder on its own branch. The builder runs only its item's own `Check` line (a scoped test plus `bun run typecheck`). There is no separate checker per item, no full unit suite and no lint per item.
- **Tracks run in parallel** where files don't overlap, with at most 4 builders at once:
  - Payroll and tax: wave 2 items 4–6, then wave 3.
  - Exits: wave 4, after the payroll and tax track.
  - Attendance: wave 5.
  - Operations: wave 6.
  - Frontend: wave 7, last, after everything else is combined.

  Inside a track, a builder starts from the previous builder's branch when they share files.
- **Test phase, once everything is built.** All branches are combined into one branch, conflicts are resolved, and then each item's `Check` is run by an independent checker. Finally the whole-plan check runs: `bun run typecheck && bun run build && bun run test:unit`. Failures go back to the item's builder.
- **Nothing changes for production.** Nothing is merged into the wave branches or `main`, and no migration is applied, until the test phase passes and the owner says yes.
- **Trade-off accepted:** bugs are found later, and a mistake in an early item can carry into the items built on top of it.

## Rules for every agent in every wave

- Do not commit, push, merge, or run `db:migrate:prod`. The owner reviews and approves each of these.
- `main` deploys straight to production, and migrations are applied by hand. Code must work both **before and after** its migration is applied. Guard new columns and tables, or say plainly that the migration has to be applied first.
- Each item has its own migration numbers, listed in the item. Use only those numbers so that items running in parallel never collide.
- Leave the deleted files under `.scratch/` alone.
- Treat `CONTEXT.md` as the vocabulary to use, and don't edit it. If an item disagrees with it, report that.
- RLS stays enabled on every table you add. Secrets go in environment variables only.
- Write user-facing text in plain English, with dates in IST and money as INR in en-IN format.

## Owner actions, outside the swarm

- Ask the CA how many years wage and attendance records must be kept under the applicable Act. Wave 6 privacy uses that number.
- In the live Supabase dashboard, confirm that the sign-in rate limits are on and the password policy (minimum 8 characters, with letters, digits and symbols) is set.
- After each wave is merged, run `bun run db:migrate:prod:check`, then `bun run db:migrate:prod`.
