# REM-004: Frontend hypotheses (FE-36, FE-50, FE-51)

Status: COMPLETED (investigation only, no code changed).
Source: code at commit 4755274 (rem/0/REM-004 base). Finding rows from docs/repository-audit/MASTER_FINDINGS.csv. Spec from docs/remediation-plan/AGENT_TASK_ASSIGNMENTS.md (REM-004). Paths are repository paths; "x.tsx:84" means line 84.
Reproduction: code-path reasoning only. No browser or dev server was run. Items marked "runtime not run" need a browser check before a fix is signed off.

## Hypothesis verdicts

| # | Hypothesis | Finding | Verdict | Route |
|---|---|---|---|---|
| H1 | Notification panel width | none (no FE row) | Refuted for phone widths of 360px and up. Clips only at about 336px and below. | Dismiss; owner input only if 320px is in scope |
| H2 | Grid viewport measured once | FE-36 | Confirmed | REM-072 |
| H3 | /auth enumeration copy | FE-50 | Needs owner input (Supabase setting) | REM-066 |
| H4 | type=month input in Safari/Firefox | FE-51 | Needs owner input (browser support target) | REM-066 |
| H5 | Popup-blocked downloads after await | FE-51 | Confirmed (code mechanism; runtime not run) | REM-066 |

## H1: Notification panel width (no finding row)

- The panel is `w-80` (320px), `absolute right-0`, inside the bell wrapper (src/components/NotificationBell.tsx:135).
- The bell button is `w-11` (44px) and sits at the header's right edge (NotificationBell.tsx:109). The panel's left edge is at `bellRight - 320`.
- With a 16px gutter, the left edge is at `vw - 16 - 320`. That is 24px on a 360px device (fits) and -16px on a 320px device (clipped about 16px).
- Verdict: Refuted for 360px and wider. Clipping is possible only at 320px-wide viewports. Not verified in a browser. No FE row covers this.
- Disposition: Dismiss. Ask the owner only if 320px devices are in the support scope.

## H2: Grid viewport measurement (FE-36)

Confirmed. Evidence:

- Viewport height is read once, in an effect with an empty dependency array (src/features/reports/ReportGrid.tsx:84-95). `setViewportHeight(el.clientHeight || 600)` runs at mount and is never updated. There is no ResizeObserver and no window resize listener anywhere in the file (grep: none). Source: ReportGrid.tsx:84-95.
- Scroll is not throttled. Every scroll event calls `setScrollTop` (ReportGrid.tsx:89-91), with no requestAnimationFrame. Each scroll re-renders the grid.
- The memo is defeated. `ReportCell` is `memo(...)` (src/features/reports/ReportCell.tsx:33). The parent passes an inline closure `onFocusCell={(r, c) => setFocusedCell(...)}` (ReportGrid.tsx:336-338), which is a new function on every ReportGrid render. Every visible cell therefore re-renders on every scroll tick.
- Line drift: the CSV cites 317-319 for this closure. It is now 336-338.
- Reproduction note: scroll a report grid with 30+ columns and 200+ rows; the React Profiler shows every rendered ReportCell re-rendering per scroll event. Not run.
- Routed to REM-072. Its spec title covers stable callbacks, rAF and ResizeObserver, which match this finding.

## H3: /auth enumeration copy (FE-50)

Partly confirmed in code. The enumeration effect depends on a Supabase setting that the repo does not pin.

- Sign-up forwards the Supabase error text verbatim. `signUp` errors are thrown (src/routes/auth.tsx:98-106), and the catch shows `err.message` as the toast (auth.tsx:116-117). Sign-in does the same (auth.tsx:86-90, 117).
- Signed-in redirect on /auth: not present. `/auth` has no `beforeLoad` (auth.tsx:19-30). The only session-based redirect is at `/` (src/routes/index.tsx:10-13). A signed-in user who opens /auth directly sees the form.
- Enumeration: the verbatim text can reveal an existing account only when email confirmations are off. This is Supabase behaviour as I understand it. I did not check the hosted project, so it is unverified. The repo has no `supabase/*.toml` that pins `enable_confirmations` (grep: none).
- Verdict: Needs owner input. Owner must confirm the email-confirmation setting in the hosted Supabase project.
- Fix direction (for REM-066): map auth errors to generic copy in the sign-up path, and redirect a signed-in user from /auth to /home.

## H4: type=month input (FE-51)

- The period picker is `<Input type="month">` (src/routes/_authenticated/payroll-runs.tsx:200-202). `onChange` stores the raw value with no validation (payroll-runs.tsx:204). The value is then sent with the run request (payroll-runs.tsx:125).
- Browser support: I could not confirm Safari or Firefox support from this repo. There is no `browserslist` in package.json and no browser matrix in the docs.
- Verdict: Needs owner input. Owner must confirm the supported browser matrix. If an unsupported browser is in scope, the fallback is a free-text input with no validation.
- Fix direction (for REM-066): a fallback control or `YYYY-MM` validation, with the value checked before it is sent.

## H5: Popup-blocked downloads after await (FE-51)

Confirmed in code. Runtime not run.

- `download()` awaits `getUrl` (src/routes/_authenticated/my-payslips.tsx:77). Only then does it create an anchor with `target="_blank"` and call `a.click()` (my-payslips.tsx:78-83).
- Browsers allow a popup only inside a short transient user-activation window after the click. An await on a server call can outlast that window. The popup is then blocked, and no error is raised.
- The success toast fires regardless (my-payslips.tsx:85-87). A blocked popup therefore shows "Opening payslip..." and opens nothing. This is the silent failure the CSV describes.
- Reproduction note: throttle the network to about 3 seconds in a browser with the popup blocker on, click Download, and check for the new tab. Not run.
- Fix direction (for REM-066): open the window synchronously before the await (`window.open('', '_blank')`, then set `location` once the URL arrives, closing it on error), or keep the same-tab navigation. Show the toast only after the window opened. The same pattern applies to every payslip download call site (my-payslips.tsx:160 and :262).

## Routing check

Acceptance requires confirmed items routed to REM-065, REM-072 or REM-066.

- FE-36 to REM-072: correct (REM-072 finding_ids include FE-36).
- FE-50 and FE-51 to REM-066: correct (both appear in REM-066 finding_ids).
- REM-065 is not needed for these three.

## Files inspected

- docs/remediation-plan/AGENT_TASK_ASSIGNMENTS.md (REM-004, REM-065, REM-066, REM-072 blocks)
- docs/remediation-plan/REMEDIATION_TASK_REGISTRY.csv (routing rows)
- docs/repository-audit/MASTER_FINDINGS.csv (FE-36, FE-50, FE-51)
- docs/repository-audit/CODE_AUDIT_REPORT.md, SECURITY_AUDIT.md, ENHANCEMENT_BACKLOG.md, IMPLEMENTATION_ROADMAP.md (cross-references)
- src/features/reports/ReportGrid.tsx, ReportCell.tsx, types.ts
- src/routes/auth.tsx, src/routes/index.tsx
- src/routes/_authenticated/payroll-runs.tsx, my-payslips.tsx
- src/components/NotificationBell.tsx
- package.json, supabase/*.toml (grep only)

## Owner questions

1. Is the Supabase project's email confirmation setting on or off? (H3)
2. Which browsers must the payroll and payslip pages support? (H4)
3. Is 320px-wide phone support required? (H1)
