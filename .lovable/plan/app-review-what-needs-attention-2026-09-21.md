# App review: what needs attention

You asked for a full, prioritised review and a written report only — no changes. I re-checked the
previously reported problems against the live app and backend first. Results below: several are
genuinely fixed, a few are not.

## Already verified in this pass

**Fixed since the last review**

- Final settlement no longer double-pays the exit month — it now checks for an existing closed
  payslip covering the last working day and pays zero for that month if one exists.
- Final settlement now reads your configured pay split and day divisor instead of fixed numbers.
- Leavers are handled correctly in payroll: people leaving mid-month stay payable, already-settled
  people drop out.

**Still open — confirmed live**

- The hourly log-in / log-out reminder job has been failing every single hour with a "page not
  found" response. Reminders and automatic log-out have never actually run for anyone.
- The nightly approval sweep does succeed, but has recorded nothing in the job history since
  19 September, so the health page under-reports what is running.
- Security tests still run against a hand-written stand-in, not the real database — this is exactly
  the blind spot that let an earlier permissions gap through.
- Input checking on every server action is hand-written rather than using the validation library
  already installed, so rules are easy to miss on new actions.
- Backend scan flags: team lists, manager-to-team assignments, and company tax identifiers (GSTIN,
  PAN, CIN) are readable by every signed-in employee.
- The Home screen logs a page-mismatch warning on load, which forces React to rebuild the screen.
- A residual settlement edge case: if the exit month's payroll is still a draft when the settlement
  is drafted, both can still pay that month.

## What the report will cover

Ten sections, each item marked Working / Needs attention / Broken, with location and one-line impact:

1. **Money correctness** — payroll, leave, attendance and final settlement calculations, including
   the draft-run edge case above and the loss-of-pay / payable-days rules.
2. **Access and privacy** — who can read salaries, tax identifiers, team structure and other
   people's records, at both the screen and database level.
3. **Reliability** — scheduled jobs actually running, job history, error handling, recovery paths.
4. **Data integrity** — orphaned records, leave balances versus approved leave, attendance days
   that conflict with leave requests.
5. **Everyday usability** — navigation labels and grouping, empty and loading states, confirmation
   before destructive actions, wording aimed at non-specialists.
6. **Screens on small windows and tables** — the wide report, payroll and directory grids.
7. **Accessibility** — remaining small tap targets and colour-only status signals.
8. **Speed** — slow screens and queries under a realistic company size.
9. **Testing confidence** — what is actually covered, what only looks covered.
10. **Documentation drift** — where the written specs and the running app disagree.

Each section ends with a short ranked list. The report closes with one prioritised table:
money and privacy first, reliability second, usability and accessibility third, tidy-up last —
each row with effort (small / medium / large) so you can pick what to act on.

## Method

- Read the live code and query the live database rather than relying on earlier notes.
- Sign in as each persona (HR, manager, team lead, employee, alumnus) and walk the journeys
  end to end, capturing what actually happens.
- Every "this is broken" claim backed by an observed result, not inference.

## Deliverable

A single Markdown document saved to your Files, plus a short summary in chat. No code or data
changes anywhere in this pass.
