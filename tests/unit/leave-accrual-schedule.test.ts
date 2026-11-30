import { describe, it, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { accrualPeriodAt, formatDateInIst } from "@/lib/timezone";

// Bug: 0039 scheduled the accrual at '40 18 28-31 * *' with a "tomorrow in IST is the 1st" guard. At
// 18:40 UTC it is already tomorrow in IST, so the guard looked two days ahead: it fired on the last
// day of the month and never in a 28-day February. 0118 runs daily and fires when IST is the 1st.

const MIGRATION = readFileSync(
  join(
    process.cwd(),
    "drizzle/migrations/0118_leave_accrual_daily_schedule.sql",
  ),
  "utf8",
);

/** The 0118 job, in JS: daily at 18:40 UTC, fires when the IST date is the 1st. */
function newJobFires(runAtUtc: Date): boolean {
  return formatDateInIst(runAtUtc).endsWith("-01");
}

/** The 0039 job, in JS: 18:40 UTC on days 28-31, fires when (now + 1 day) in IST is the 1st. */
function oldJobFires(runAtUtc: Date): boolean {
  if (runAtUtc.getUTCDate() < 28) return false;
  const plusOneDay = new Date(runAtUtc.getTime() + 86_400_000);
  return formatDateInIst(plusOneDay).endsWith("-01");
}

function dailyRunsAt1840Utc(year: number): Date[] {
  const runs: Date[] = [];
  for (
    let t = Date.UTC(year, 0, 1, 18, 40);
    t < Date.UTC(year + 1, 0, 1, 18, 40);
    t += 86_400_000
  ) {
    runs.push(new Date(t));
  }
  return runs;
}

describe("monthly leave accrual schedule (0118)", () => {
  it("schedules a daily 18:40 UTC run guarded on the IST date being the 1st", () => {
    expect(MIGRATION).toContain("'leave-accrual-monthly'");
    expect(MIGRATION).toContain("'40 18 * * *'");
    expect(MIGRATION).toContain(
      "WHERE extract(day from now() at time zone 'Asia/Kolkata') = 1",
    );
    expect(MIGRATION).toContain("cron.unschedule('leave-accrual-monthly')");
    const job = MIGRATION.match(/\$job\$([\s\S]*?)\$job\$/)?.[1] ?? "";
    expect(job).toContain("trigger_scheduled_route('leave_accrual'");
    expect(job).not.toContain("interval");
  });

  it("documents the old bug: the 0039 job skipped a 28-day February", () => {
    const fired = dailyRunsAt1840Utc(2026).filter(oldJobFires);
    const months = fired.map((d) => accrualPeriodAt(d).month);
    expect(months).not.toContain(2);
  });

  for (const year of [2026, 2027, 2028]) {
    it(`fires exactly once per month in ${year}, crediting each month once (February included)`, () => {
      const fired = dailyRunsAt1840Utc(year - 1)
        .concat(dailyRunsAt1840Utc(year))
        .filter(newJobFires)
        .map((d) => accrualPeriodAt(d))
        .filter((p) => p.year === year);
      expect(fired.map((p) => p.month)).toEqual([
        1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12,
      ]);
    });
  }
});

describe("accrualPeriodAt: the month a run credits", () => {
  it("credits March for the run at 00:10 IST on 1 March (18:40 UTC on 28 Feb)", () => {
    expect(accrualPeriodAt(new Date("2026-02-28T18:40:00Z"))).toEqual({
      year: 2026,
      month: 3,
    });
  });

  it("credits January of the new year for the run at 00:10 IST on 1 January", () => {
    expect(accrualPeriodAt(new Date("2026-12-31T18:40:00Z"))).toEqual({
      year: 2027,
      month: 1,
    });
  });

  it("uses IST, not UTC, at the month boundary", () => {
    // 23:59 IST on 30 Nov is still November; 00:00 IST on 1 Dec is December.
    expect(accrualPeriodAt(new Date("2026-11-30T18:29:00Z"))).toEqual({
      year: 2026,
      month: 11,
    });
    expect(accrualPeriodAt(new Date("2026-11-30T18:30:00Z"))).toEqual({
      year: 2026,
      month: 12,
    });
  });

  it("credits the current IST month for the daily GitHub workflow run (06:00 IST)", () => {
    expect(accrualPeriodAt(new Date("2026-02-15T00:30:00Z"))).toEqual({
      year: 2026,
      month: 2,
    });
  });
});
