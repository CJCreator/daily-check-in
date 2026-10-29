import test from "node:test";
import assert from "node:assert/strict";

import {
  getLeavePresetDates,
  calculateLeaveWorkingDays,
  calculateProjectedBalance,
  validateLeaveApplication,
  createDeferredAction,
} from "../../src/lib/leave-application";

test("Adaptive Leave: presets resolve valid single-day date ranges", () => {
  const baseDate = "2026-10-21"; // Wednesday

  const todayPreset = getLeavePresetDates("today", baseDate);
  assert.equal(todayPreset.startDate, "2026-10-21");
  assert.equal(todayPreset.endDate, "2026-10-21");

  const tomorrowPreset = getLeavePresetDates("tomorrow", baseDate);
  assert.equal(tomorrowPreset.startDate, "2026-10-22");
  assert.equal(tomorrowPreset.endDate, "2026-10-22");

  const fridayPreset = getLeavePresetDates("friday", baseDate);
  assert.equal(fridayPreset.startDate, "2026-10-23");
  assert.equal(fridayPreset.endDate, "2026-10-23");

  const mondayPreset = getLeavePresetDates("monday", baseDate);
  assert.equal(mondayPreset.startDate, "2026-10-26");
  assert.equal(mondayPreset.endDate, "2026-10-26");
});

test("Adaptive Leave: calculates working days excluding weekends and holidays", () => {
  // Thursday 2026-10-22 to Tuesday 2026-10-27
  // Days: Thu(22), Fri(23), Sat(24), Sun(25), Mon(26), Tue(27) = 4 working days
  const workingDays = calculateLeaveWorkingDays("2026-10-22", "2026-10-27");
  assert.equal(workingDays, 4);

  // With a holiday on Friday 2026-10-23
  const withHoliday = calculateLeaveWorkingDays("2026-10-22", "2026-10-27", [
    "2026-10-23",
  ]);
  assert.equal(withHoliday, 3);

  // Weekend only: Saturday 2026-10-24 to Sunday 2026-10-25
  const weekendDays = calculateLeaveWorkingDays("2026-10-24", "2026-10-25");
  assert.equal(weekendDays, 0);
});

test("Adaptive Leave: live balance projection and overdraft warning", () => {
  // Current balance: 5 days, requesting 2 working days
  const normalProjection = calculateProjectedBalance(5, 2);
  assert.equal(normalProjection.currentBalance, 5);
  assert.equal(normalProjection.requestedDays, 2);
  assert.equal(normalProjection.projectedBalance, 3);
  assert.equal(normalProjection.exceedsBalance, false);

  // Current balance: 2 days, requesting 4 working days (overdraft)
  const overdraftProjection = calculateProjectedBalance(2, 4);
  assert.equal(overdraftProjection.projectedBalance, -2);
  assert.equal(overdraftProjection.exceedsBalance, true);
});

test("Adaptive Leave: validation covers range cap, working days, and past-date note requirement", () => {
  const today = "2026-10-21";

  // 1. Missing category
  const missingCode = validateLeaveApplication({
    startDate: "2026-10-22",
    endDate: "2026-10-22",
    codeId: null,
    today,
  });
  assert.equal(missingCode.valid, false);
  assert.match(missingCode.errors.code ?? "", /select a leave category/i);

  // 2. Inverted dates
  const inverted = validateLeaveApplication({
    startDate: "2026-10-25",
    endDate: "2026-10-22",
    codeId: "cl-1",
    today,
  });
  assert.equal(inverted.valid, false);
  assert.match(inverted.errors.dates ?? "", /cannot be earlier/i);

  // 3. Weekend only (0 working days)
  const weekendOnly = validateLeaveApplication({
    startDate: "2026-10-24", // Saturday
    endDate: "2026-10-25", // Sunday
    codeId: "cl-1",
    today,
  });
  assert.equal(weekendOnly.valid, false);
  assert.match(weekendOnly.errors.workingDays ?? "", /no working days/i);

  // 4. Exceeds range cap (35 days > 30)
  const overCap = validateLeaveApplication({
    startDate: "2026-11-01",
    endDate: "2026-12-05",
    codeId: "cl-1",
    today,
    maxDays: 30,
  });
  assert.equal(overCap.valid, false);
  assert.match(
    overCap.errors.rangeCap ?? "",
    /cannot exceed 30 consecutive days/i,
  );

  // 5. Past-dated request without reason note
  const pastWithoutNote = validateLeaveApplication({
    startDate: "2026-10-15",
    endDate: "2026-10-16",
    codeId: "cl-1",
    note: "",
    today,
  });
  assert.equal(pastWithoutNote.valid, false);
  assert.match(pastWithoutNote.errors.note ?? "", /reason note is required/i);

  // 6. Past-dated request WITH reason note is valid
  const pastWithNote = validateLeaveApplication({
    startDate: "2026-10-15",
    endDate: "2026-10-16",
    codeId: "cl-1",
    note: "Medical appointment verification provided",
    today,
  });
  assert.equal(pastWithNote.valid, true);
  assert.equal(Object.keys(pastWithNote.errors).length, 0);
  assert.equal(pastWithNote.workingDays, 2);
});

test("Adaptive Leave: withdrawal deferred action allows undo within 5 seconds", async () => {
  let committed = false;

  const action = createDeferredAction(async () => {
    committed = true;
  }, 100); // 100ms for test speed

  assert.equal(committed, false);
  assert.equal(action.isCancelled(), false);

  // Undo before timer expires
  action.undo();
  assert.equal(action.isCancelled(), true);

  await new Promise((r) => setTimeout(r, 150));
  assert.equal(committed, false); // was successfully cancelled

  // Now test non-cancelled commit
  let executed = false;
  const commitAction = createDeferredAction(async () => {
    executed = true;
  }, 50);

  await commitAction.promise;
  assert.equal(executed, true);
});
