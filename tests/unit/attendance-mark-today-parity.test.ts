import { describe, expect, it } from "bun:test";
import fs from "node:fs";
import path from "node:path";

const read = (f: string) =>
  fs.readFileSync(path.resolve(process.cwd(), f), "utf8");

const mark = read("src/routes/_authenticated/mark.tsx");
const dayDialog = read("src/features/attendance/DayDialog.tsx");
const functions = read("src/lib/approvals.functions.ts");
const cockpit = read("src/components/home/CockpitHome.tsx");

describe("Attendance page: no clearing, Home parity when marking today", () => {
  it("offers no Clear entry and no clear server call", () => {
    expect(dayDialog).not.toContain("Clear entry");
    expect(dayDialog).not.toContain("clear.mutate");
    expect(mark).not.toContain("clearAttendanceEntry");
    expect(mark).not.toContain("const clear = useMutation");
    expect(mark).not.toContain('from("attendance_entries")');
    expect(functions).not.toContain("clearAttendanceEntry");
  });

  it("tells a self-marked today entry who can correct it", () => {
    expect(dayDialog).toContain("Marked by mistake? Ask your approver or HR");
  });

  it("mark.tsx sends slot and confirmCancelLeave to punchAttendance", () => {
    expect(mark).toContain("slot,");
    expect(mark).toContain("confirmCancelLeave: Boolean(confirmCancelLeave)");
    expect(mark).toContain("checkSelfPunchEligibility");
  });

  it("the optimistic entry carries the slot", () => {
    const optimistic = mark.slice(mark.indexOf("onMutate"));
    expect(optimistic).toContain("slot,");
  });

  it("DayDialog has the half-day choice and the leave-collision confirm", () => {
    expect(dayDialog).toContain("SlotSelector");
    expect(dayDialog).toContain("LeaveCollisionDialog");
    expect(dayDialog).toContain("confirmCancelLeave: true");
    expect(dayDialog).toContain("approvedTodayLeave");
  });

  it("Home and the Attendance page share one SlotSelector", () => {
    expect(cockpit).toContain("@/features/attendance/SlotSelector");
    expect(cockpit).not.toContain("function SlotSelector");
    expect(dayDialog).toContain("@/features/attendance/SlotSelector");
  });
});
