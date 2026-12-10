import { readFileSync } from "node:fs";
import { describe, expect, it } from "bun:test";

const route = readFileSync("src/routes/_authenticated/holidays.tsx", "utf8");
const dialogs = readFileSync(
  "src/features/holidays/HolidayDialogs.tsx",
  "utf8",
);
const setting = readFileSync(
  "src/features/holidays/OptionalHolidayCodeSetting.tsx",
  "utf8",
);

describe("holidays audit fixes", () => {
  it("GAP-11: claim says it was sent for approval", () => {
    expect(route).not.toContain("claimed successfully");
    expect(route).toContain("Sent for approval");
  });
  it("GAP-12: quota hidden for non-claimers and while loading/failed", () => {
    expect(route).toContain("canClaim && !claimsLoading && !claimsFailed");
    expect(route).not.toContain("?? 0} /");
  });
  it("GAP-13: friendly date, HR-only hint", () => {
    expect(route).toContain("formatDayShortIst(holiday.holiday_date)");
    expect(route).not.toContain("en-US");
    expect(route).toContain("has not added any holidays");
  });
  it("GAP-14: more than three years", () => {
    expect(route).toContain("currentYear - 2 + i");
  });
  it("GAP-15: mobile menu for secondary actions", () => {
    expect(route).toContain("DropdownMenu");
    expect(route).toContain("More holiday actions");
  });
  it("ADM-19: friendly dates, delete via ConfirmDialog with mutateAsync", () => {
    expect(dialogs).toContain("formatDateIst(h.holiday_date)");
    expect(dialogs).toContain("<ConfirmDialog");
    expect(dialogs).toContain("mutateAsync");
  });
  it("C-05: no raw palette colours", () => {
    for (const src of [route, dialogs, setting]) {
      expect(src).not.toMatch(/(emerald|red|amber|green)-\d{2,3}/);
      expect(src).not.toContain("text-[11px]");
    }
    expect(setting).toContain("text-destructive-text");
  });
});
