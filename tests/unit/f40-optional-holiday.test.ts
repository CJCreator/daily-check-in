import * as bunTest from "bun:test";
import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { InMemoryTestDatabase } from "../fixtures/test-db";
import { seedDatabase, TEST_IDS } from "../fixtures/seed";
import {
  claimOptionalHolidayCore,
  getMyOptionalHolidayClaimsCore,
} from "@/lib/holidays.functions";

// The local bun:test declarations omit setSystemTime, which Bun exports at runtime.
const { setSystemTime } = bunTest as typeof bunTest & {
  setSystemTime: (now?: Date | number) => void;
};

// F40 (decision D5): "Optional holidays: approval and quota? Approval
// through the normal chain; quota is configurable in Leave Rules, default
// 2 per year; only real claims count toward it."

const OPT_HOLIDAY_ID = "hol-opt-test";
const OPT_HOLIDAY_DATE = "2026-10-20";

describe("F40: optional holiday claims go through approval and a configurable quota", () => {
  let db: InMemoryTestDatabase;
  let client: any;
  const context = {
    supabase: null as any,
    userId: TEST_IDS.users.employee,
  };

  beforeEach(async () => {
    // Freeze the clock before the October holiday so the default claims are
    // future-dated. Without this the suite changes behaviour once the wall
    // clock passes OPT_HOLIDAY_DATE: submitLeaveRequestRangeCore prefixes
    // past-dated notes with "[Past-dated] " and the assertions below shift.
    setSystemTime(new Date("2026-10-01T06:00:00.000Z"));

    db = new InMemoryTestDatabase();
    await seedDatabase(db);
    client = db.createClient();
    context.supabase = client;

    db.tables.company_holidays = [
      ...db.tables.company_holidays,
      {
        id: OPT_HOLIDAY_ID,
        name: "Floating Festival",
        date: OPT_HOLIDAY_DATE,
        is_optional: true,
        year: 2026,
      },
    ];
    // HR designates the leave type optional-holiday claims use (W5-5: kept in
    // app_config; claims are refused until HR picks one). CL
    // (TEST_IDS.codes.requiresApproval) requires approval, which exercises the
    // "always through the approval chain, never auto-approved" fix.
    db.tables.app_config = [
      ...(db.tables.app_config ?? []),
      {
        key: "optional_holiday_leave_code_id",
        value: TEST_IDS.codes.requiresApproval,
      },
    ];
  });

  afterEach(() => setSystemTime());

  it("routes the claim through the normal approval chain instead of auto-approving", async () => {
    const res = await claimOptionalHolidayCore({
      holidayId: OPT_HOLIDAY_ID,
      context,
    });
    expect(res.ok).toBe(true);
    expect((res as any).requestId).toBeTruthy();

    const request = db.tables.leave_requests.find(
      (r: any) => r.id === (res as any).requestId,
    );
    expect(request).toBeTruthy();
    expect(request.status).toBe("pending"); // never auto-approved
    expect(request.note).toMatch(/^Optional Holiday:/);
  });

  it("refuses a second claim on the same date", async () => {
    await claimOptionalHolidayCore({ holidayId: OPT_HOLIDAY_ID, context });

    await expect(
      claimOptionalHolidayCore({ holidayId: OPT_HOLIDAY_ID, context }),
    ).rejects.toThrow(/already claimed/i);
  });

  it("still counts a past-dated claim that the router prefixed with [Past-dated]", async () => {
    // Regression: submitLeaveRequestRangeCore rewrites a past-dated note to
    // "[Past-dated] Optional Holiday: ...", but the quota and duplicate
    // checks only matched notes that began with "Optional Holiday:", so a
    // past claim vanished from both.
    setSystemTime(new Date("2026-11-15T06:00:00.000Z"));

    await claimOptionalHolidayCore({ holidayId: OPT_HOLIDAY_ID, context });

    const claims = await getMyOptionalHolidayClaimsCore({
      year: 2026,
      context,
    });
    expect(claims.claimedDates).toEqual([OPT_HOLIDAY_DATE]);
    expect(claims.remainingQuota).toBe(1);

    await expect(
      claimOptionalHolidayCore({ holidayId: OPT_HOLIDAY_ID, context }),
    ).rejects.toThrow(/already claimed/i);
  });

  it("stores the claim on the holiday's calendar date on any server timezone", async () => {
    // Regression: the date range was built by formatting a UTC-midnight Date
    // with local getters, so a server west of UTC stored the claim one day
    // early (CI runs there). The stored date must not depend on the host TZ.
    const previousTz = process.env.TZ;
    process.env.TZ = "America/New_York";
    try {
      const res = await claimOptionalHolidayCore({
        holidayId: OPT_HOLIDAY_ID,
        context,
      });
      const request = db.tables.leave_requests.find(
        (r: any) => r.id === (res as any).requestId,
      );
      expect(request.date).toBe(OPT_HOLIDAY_DATE);
    } finally {
      process.env.TZ = previousTz;
    }
  });

  it("enforces the configured quota (default 2) and stops after it's reached", async () => {
    const extraHolidays = ["2026-11-03", "2026-12-08"].map((date, i) => ({
      id: `hol-extra-${i}`,
      name: `Extra Optional ${i}`,
      date,
      is_optional: true,
      year: 2026,
    }));
    db.tables.company_holidays = [
      ...db.tables.company_holidays,
      ...extraHolidays,
    ];

    await claimOptionalHolidayCore({ holidayId: OPT_HOLIDAY_ID, context });
    await claimOptionalHolidayCore({ holidayId: "hol-extra-0", context });

    // Third claim (default quota is 2) must be refused.
    await expect(
      claimOptionalHolidayCore({ holidayId: "hol-extra-1", context }),
    ).rejects.toThrow(/quota/i);
  });

  it("respects a quota configured higher than the default 2", async () => {
    db.tables.company_profile = [
      { id: 1, legal_name: "Test Co", optional_holiday_quota: 3 },
    ];
    const extraHolidays = ["2026-11-03", "2026-12-08"].map((date, i) => ({
      id: `hol-extra-${i}`,
      name: `Extra Optional ${i}`,
      date,
      is_optional: true,
      year: 2026,
    }));
    db.tables.company_holidays = [
      ...db.tables.company_holidays,
      ...extraHolidays,
    ];

    await claimOptionalHolidayCore({ holidayId: OPT_HOLIDAY_ID, context });
    await claimOptionalHolidayCore({ holidayId: "hol-extra-0", context });
    // A third claim now succeeds because the configured quota is 3.
    const third = await claimOptionalHolidayCore({
      holidayId: "hol-extra-1",
      context,
    });
    expect(third.ok).toBe(true);
  });

  it("does not count a plain attendance mark toward the quota — only real claims", async () => {
    // Mark plain Present on the optional-holiday date directly (not via a
    // claim) — the old implementation's quota counted any attendance_entries
    // row on an optional-holiday date, even a plain "P".
    db.tables.attendance_entries.push({
      id: "att-plain-present",
      employee_id: TEST_IDS.employees.employee,
      date: OPT_HOLIDAY_DATE,
      code_id: TEST_IDS.codes.noApproval,
      approval_state: "approved",
    });

    const claims = await getMyOptionalHolidayClaimsCore({
      year: 2026,
      context,
    });
    expect(claims.claimedDates).toEqual([]);
    expect(claims.remainingQuota).toBe(2);
  });

  it("refuses a past-dated claim once a payslip already covers that period", async () => {
    // The frozen clock is 2026-10-01, so May 2026 is safely in the past and
    // the past-dated branch fires.
    const pastHolidayId = "hol-opt-past";
    db.tables.company_holidays = [
      ...db.tables.company_holidays,
      {
        id: pastHolidayId,
        name: "Past Optional Holiday",
        date: "2026-05-15",
        is_optional: true,
        year: 2026,
      },
    ];
    db.tables.payslips.push({
      id: "slip-may-2026",
      employee_id: TEST_IDS.employees.employee,
      period_start: "2026-05-01",
      period_end: "2026-05-31",
      status: "approved",
    });

    await expect(
      claimOptionalHolidayCore({ holidayId: pastHolidayId, context }),
    ).rejects.toThrow(/payslip has already been generated/i);
  });
});

describe("a cancelled optional holiday gives the quota back (issue 35)", () => {
  afterEach(() => setSystemTime());

  it("is counted neither when listing claims nor when claiming again", async () => {
    setSystemTime(new Date("2026-10-01T06:00:00.000Z"));
    const db = new InMemoryTestDatabase();
    await seedDatabase(db);
    const context = {
      supabase: db.createClient() as any,
      userId: TEST_IDS.users.employee,
    };
    db.tables.company_holidays = [
      {
        id: OPT_HOLIDAY_ID,
        name: "Floating Festival",
        date: OPT_HOLIDAY_DATE,
        is_optional: true,
        year: 2026,
      },
    ];
    db.tables.app_config = [
      {
        key: "optional_holiday_leave_code_id",
        value: TEST_IDS.codes.requiresApproval,
      },
    ];
    await claimOptionalHolidayCore({ holidayId: OPT_HOLIDAY_ID, context });
    db.tables.leave_requests[db.tables.leave_requests.length - 1]!.status =
      "cancelled";
    db.tables.attendance_entries = [];

    const claims = await getMyOptionalHolidayClaimsCore({
      year: 2026,
      context,
    });
    expect(claims.claimedDates).toEqual([]);
    const again = await claimOptionalHolidayCore({
      holidayId: OPT_HOLIDAY_ID,
      context,
    });
    expect(again.ok).toBe(true);
  });
});
