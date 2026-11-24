# 06: Night Shift Majority Hours Rule & Comp-Off Alignment

**What to build:**
Continuous work sessions that cross midnight are attributed to whichever calendar date contains the majority (>50%) of worked hours for the purpose of week-off, company holiday, and comp-off evaluation. A night shift starting at 22:00 on Friday and ending at 06:00 on Saturday (2 hours Friday, 6 hours Saturday) is evaluated as a Saturday shift, eligible for weekend comp-off if Saturday is a scheduled Week-Off. Conversely, a night shift starting at 22:00 on Sunday and ending at 06:00 on Monday (2 hours Sunday, 6 hours Monday) is evaluated as a normal Monday working shift.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] `deriveWorkSession` and `shiftEndFor` compute worked hours per calendar date for cross-midnight sessions.
- [ ] `creditCompOffIfEligible` evaluates week-off and holiday status based on the majority-hours date.
- [ ] Attendance summaries and weekly hour counters attribute session hours accurately.
- [ ] Home cockpit and attendance reports reflect the majority-date classification.
- [ ] Unit tests verify Friday night, Sunday night, and holiday boundary shift scenarios.
