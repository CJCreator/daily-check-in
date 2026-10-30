import { describe, expect, test } from "bun:test";

import {
  addMonthsIso,
  applyProbationDecision,
  isTaskOverdue,
  pickReviewerUserIds,
  probationEndDate,
  probationReminderMessage,
  probationReminderWindow,
  taskDueDate,
} from "@/lib/onboarding-checklist";
import { formatDateInIst } from "@/lib/timezone";

describe("taskDueDate", () => {
  test("adds the offset to the join date", () => {
    expect(taskDueDate("2026-01-10", 0)).toBe("2026-01-10");
    expect(taskDueDate("2026-01-10", 3)).toBe("2026-01-13");
    expect(taskDueDate("2026-01-10", 30)).toBe("2026-02-09");
  });

  test("crosses month and year ends", () => {
    expect(taskDueDate("2026-12-31", 1)).toBe("2027-01-01");
    expect(taskDueDate("2026-01-31", 30)).toBe("2026-03-02");
  });

  test("handles leap years", () => {
    expect(taskDueDate("2024-02-28", 1)).toBe("2024-02-29");
    expect(taskDueDate("2024-02-28", 2)).toBe("2024-03-01");
    expect(taskDueDate("2025-02-28", 1)).toBe("2025-03-01");
  });

  test("rejects an invalid join date", () => {
    expect(() => taskDueDate("2026-02-30", 1)).toThrow();
    expect(() => taskDueDate("tomorrow", 1)).toThrow();
  });

  test("does not depend on the machine timezone: a late-evening UTC instant is the next IST day", () => {
    // 20:00 UTC on 31 January is 01:30 IST on 1 February, so a hire joining "today" in IST joins on 1 February.
    const joinIst = formatDateInIst(new Date("2026-01-31T20:00:00Z"));
    expect(joinIst).toBe("2026-02-01");
    expect(taskDueDate(joinIst, 7)).toBe("2026-02-08");
  });
});

describe("addMonthsIso", () => {
  test("clamps to the last day of a shorter month", () => {
    expect(addMonthsIso("2026-08-31", 6)).toBe("2027-02-28");
    expect(addMonthsIso("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonthsIso("2024-01-31", 1)).toBe("2024-02-29");
    expect(addMonthsIso("2026-03-31", 1)).toBe("2026-04-30");
  });

  test("carries across years", () => {
    expect(addMonthsIso("2026-11-15", 3)).toBe("2027-02-15");
    expect(addMonthsIso("2026-12-01", 12)).toBe("2027-12-01");
  });
});

describe("probationEndDate", () => {
  test("is the day before the same date N months later", () => {
    expect(probationEndDate("2026-01-15", 6)).toBe("2026-07-14");
    expect(probationEndDate("2026-01-01", 3)).toBe("2026-03-31");
  });

  test("month-end joins clamp first, then step back a day", () => {
    expect(probationEndDate("2026-08-31", 6)).toBe("2027-02-27");
    expect(probationEndDate("2026-01-31", 1)).toBe("2026-02-27");
    expect(probationEndDate("2026-05-31", 1)).toBe("2026-06-29");
  });

  test("leap years", () => {
    expect(probationEndDate("2023-08-31", 6)).toBe("2024-02-28");
    expect(probationEndDate("2023-09-01", 6)).toBe("2024-02-29");
    expect(probationEndDate("2024-02-29", 12)).toBe("2025-02-27");
    expect(probationEndDate("2024-02-29", 24)).toBe("2026-02-27");
  });

  test("zero months means no probation", () => {
    expect(probationEndDate("2026-01-15", 0)).toBeNull();
  });

  test("rejects bad input", () => {
    expect(() => probationEndDate("2026-01-15", -1)).toThrow();
    expect(() => probationEndDate("2026-01-15", 25)).toThrow();
    expect(() => probationEndDate("2026-01-15", 1.5)).toThrow();
    expect(() => probationEndDate("not-a-date", 6)).toThrow();
  });

  test("a join at 23:30 IST stays on that IST day", () => {
    const joinIst = formatDateInIst(new Date("2026-01-14T18:00:00Z")); // 23:30 IST on 14 Jan
    expect(joinIst).toBe("2026-01-14");
    expect(probationEndDate(joinIst, 6)).toBe("2026-07-13");
  });
});

describe("probationReminderWindow", () => {
  const end = "2026-07-14";

  test("nothing before the window opens", () => {
    expect(probationReminderWindow(end, "2026-07-06", 7)).toBeNull();
  });

  test("the reminder window opens N days before the end", () => {
    expect(probationReminderWindow(end, "2026-07-07", 7)).toBe(7);
    expect(probationReminderWindow(end, "2026-07-10", 7)).toBe(7);
    expect(probationReminderWindow(end, "2026-07-13", 7)).toBe(7);
  });

  test("the day itself is window 0", () => {
    expect(probationReminderWindow(end, "2026-07-14", 7)).toBe(0);
  });

  test("nothing once the end date has passed", () => {
    expect(probationReminderWindow(end, "2026-07-15", 7)).toBeNull();
  });

  test("a reminder length of 0 only fires on the day", () => {
    expect(probationReminderWindow(end, "2026-07-13", 0)).toBeNull();
    expect(probationReminderWindow(end, "2026-07-14", 0)).toBe(0);
  });

  test("works across a month end", () => {
    expect(probationReminderWindow("2026-03-02", "2026-02-27", 7)).toBe(7);
    expect(probationReminderWindow("2024-03-01", "2024-02-29", 7)).toBe(7);
  });
});

describe("probationReminderMessage", () => {
  test("says when it ends and what to do", () => {
    expect(probationReminderMessage(7, "2026-07-14", "Asha")).toContain(
      "Asha's probation ends on 2026-07-14",
    );
    expect(probationReminderMessage(0, "2026-07-14", "Asha")).toContain(
      "ends today",
    );
  });
});

describe("pickReviewerUserIds", () => {
  test("prefers the reporting manager, then the team lead, then HR", () => {
    const hr = ["hr1", "hr2"];
    expect(
      pickReviewerUserIds({
        managerUserId: "m",
        leadUserId: "l",
        hrUserIds: hr,
      }),
    ).toEqual(["m"]);
    expect(
      pickReviewerUserIds({
        managerUserId: null,
        leadUserId: "l",
        hrUserIds: hr,
      }),
    ).toEqual(["l"]);
    expect(
      pickReviewerUserIds({
        managerUserId: undefined,
        leadUserId: null,
        hrUserIds: hr,
      }),
    ).toEqual(hr);
  });
});

describe("isTaskOverdue", () => {
  test("only pending tasks past their due date", () => {
    expect(
      isTaskOverdue({ status: "pending", due_on: "2026-01-09" }, "2026-01-10"),
    ).toBe(true);
    expect(
      isTaskOverdue({ status: "pending", due_on: "2026-01-10" }, "2026-01-10"),
    ).toBe(false);
    expect(
      isTaskOverdue({ status: "done", due_on: "2026-01-01" }, "2026-01-10"),
    ).toBe(false);
    expect(
      isTaskOverdue({ status: "waived", due_on: "2026-01-01" }, "2026-01-10"),
    ).toBe(false);
  });
});

describe("applyProbationDecision", () => {
  const onProbation = {
    probation_end_date: "2026-07-14",
    probation_status: "on_probation" as const,
  };

  test("confirming records the confirmation date and keeps the end date", () => {
    expect(
      applyProbationDecision(onProbation, {
        action: "confirm",
        confirmedOn: "2026-07-10",
      }),
    ).toEqual({
      probation_status: "confirmed",
      probation_end_date: "2026-07-14",
      probation_confirmed_on: "2026-07-10",
    });
  });

  test("an extended person can still be confirmed", () => {
    expect(
      applyProbationDecision(
        { probation_end_date: "2026-10-14", probation_status: "extended" },
        { action: "confirm", confirmedOn: "2026-10-01" },
      ).probation_status,
    ).toBe("confirmed");
  });

  test("a confirmed person cannot be confirmed or extended again", () => {
    const confirmed = {
      probation_end_date: "2026-07-14",
      probation_status: "confirmed" as const,
    };
    expect(() =>
      applyProbationDecision(confirmed, {
        action: "confirm",
        confirmedOn: "2026-08-01",
      }),
    ).toThrow();
    expect(() =>
      applyProbationDecision(confirmed, {
        action: "extend",
        newEndDate: "2026-12-01",
      }),
    ).toThrow();
  });

  test("extending needs a later end date", () => {
    expect(
      applyProbationDecision(onProbation, {
        action: "extend",
        newEndDate: "2026-10-14",
      }),
    ).toEqual({
      probation_status: "extended",
      probation_end_date: "2026-10-14",
      probation_confirmed_on: null,
    });
    expect(() =>
      applyProbationDecision(onProbation, {
        action: "extend",
        newEndDate: "2026-07-14",
      }),
    ).toThrow();
    expect(() =>
      applyProbationDecision(onProbation, {
        action: "extend",
        newEndDate: "2026-02-30",
      }),
    ).toThrow();
  });
});
