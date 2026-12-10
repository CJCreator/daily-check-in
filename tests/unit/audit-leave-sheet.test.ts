import { describe, it, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  listLeaveSkippedDates,
  validateLeaveApplication,
} from "../../src/lib/leave-application";

const src = readFileSync(
  join(process.cwd(), "src/components/leave/LeaveRequestSheet.tsx"),
  "utf8",
);

describe("leave sheet audit fixes", () => {
  it("DAY-02 explains the consequence of exceeding the balance", () => {
    expect(src).toContain("Loss of Pay");
    expect(src).toContain("(LOP)");
  });
  it("DAY-32 uses shared toggle groups, field errors and linked errors", () => {
    expect(src).toContain("<ToggleGroup");
    expect(src).toContain("<FieldError");
    expect(src).toContain("aria-describedby");
    expect(src).not.toContain("text-destructive font");
    expect(src).not.toContain("text-[11px]");
    expect(src).not.toContain("emerald");
  });
  it("DAY-33 uses contrastText, not white", () => {
    expect(src).toContain("contrastText(code.color)");
    expect(src).not.toContain('"#fff"');
  });
  it("DAY-34 lists skipped dates", () => {
    expect(src).toContain("listLeaveSkippedDates");
    expect(src).toContain("Not counted as leave");
  });
  it("lists holidays and week-offs in range", () => {
    // 2026-12-05 Sat, 2026-12-06 Sun, 2026-12-07 Mon (holiday)
    const out = listLeaveSkippedDates("2026-12-04", "2026-12-08", [
      "2026-12-07",
    ]);
    expect(out.map((d) => d.reason)).toEqual([
      "week_off",
      "week_off",
      "holiday",
    ]);
    expect(listLeaveSkippedDates("2026-12-08", "2026-12-04")).toEqual([]);
  });
  it("keeps the no-working-days message", () => {
    const v = validateLeaveApplication({
      startDate: "2026-12-05",
      endDate: "2026-12-06",
      codeId: "x",
      today: "2026-12-01",
    });
    expect(v.errors.workingDays).toMatch(/no working days/i);
  });
});
