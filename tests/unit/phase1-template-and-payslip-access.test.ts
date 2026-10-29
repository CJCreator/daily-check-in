import { describe, expect, it } from "bun:test";
import { isOwnerPayslipWindowOpen } from "@/lib/payroll.functions";

const DAY = 24 * 60 * 60 * 1000;
// last working day 2026-01-01 (UTC midnight); 90-day window ends 2026-04-01T00:00Z
const LWD = "2026-01-01";
const END_90 = Date.parse("2026-01-01T00:00:00Z") + 90 * DAY;

describe("isOwnerPayslipWindowOpen (S6 owner payslip window)", () => {
  it("does not restrict employees who are not settled", () => {
    expect(
      isOwnerPayslipWindowOpen(
        {
          offboarding_status: "active",
          last_working_day: null,
          exit_date: null,
        },
        90,
        END_90 + 365 * DAY,
      ),
    ).toBe(true);
    expect(
      isOwnerPayslipWindowOpen(
        { offboarding_status: "notice_period", last_working_day: LWD },
        90,
        END_90 + 365 * DAY,
      ),
    ).toBe(true);
  });

  it("allows a settled employee inside the window and up to its exact end", () => {
    const settled = {
      offboarding_status: "settled_and_archived",
      last_working_day: LWD,
    };
    expect(isOwnerPayslipWindowOpen(settled, 90, END_90 - DAY)).toBe(true);
    expect(isOwnerPayslipWindowOpen(settled, 90, END_90)).toBe(true);
  });

  it("denies a settled employee once the window has passed", () => {
    const settled = {
      offboarding_status: "settled_and_archived",
      last_working_day: LWD,
    };
    expect(isOwnerPayslipWindowOpen(settled, 90, END_90 + 1)).toBe(false);
  });

  it("uses the configured window length", () => {
    const settled = {
      offboarding_status: "settled_and_archived",
      last_working_day: LWD,
    };
    const now = END_90 + 1; // past 90 days, inside 180
    expect(isOwnerPayslipWindowOpen(settled, 180, now)).toBe(true);
    expect(isOwnerPayslipWindowOpen(settled, 90, now)).toBe(false);
  });

  it("falls back to exit_date when last_working_day is null, as COALESCE does", () => {
    const settled = {
      offboarding_status: "settled_and_archived",
      last_working_day: null,
      exit_date: LWD,
    };
    expect(isOwnerPayslipWindowOpen(settled, 90, END_90)).toBe(true);
    expect(isOwnerPayslipWindowOpen(settled, 90, END_90 + 1)).toBe(false);
  });

  it("denies a settled employee with no last working day or exit date", () => {
    expect(
      isOwnerPayslipWindowOpen(
        {
          offboarding_status: "settled_and_archived",
          last_working_day: null,
          exit_date: null,
        },
        90,
        0,
      ),
    ).toBe(false);
  });
});
