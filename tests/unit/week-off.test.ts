import { describe, it, expect } from "bun:test";
import {
  resolveWeekOff,
  resolveWeekOffRule,
  companyWeekOffTest,
  type WeekOffRuleRow,
} from "@/lib/week-off";
import { checkPunchBounds } from "@/lib/punch-bounds";
import {
  countUnmarkedPastWorkingDays,
  formatRollingDayCode,
} from "@/lib/attendance";
import {
  calculateLeaveWorkingDays,
  validateLeaveApplication,
} from "@/lib/leave-application";

// October 2026: Sat 3, 10, 17, 24, 31 (2nd and 4th are 10 and 24). Sun 4, 11, 18, 25.
// Mon 26, Wed 28. Thu 29 is "today" in the attendance checks.
const SAT_1ST = "2026-10-03";
const SAT_2ND = "2026-10-10";
const SAT_4TH = "2026-10-24";
const SUN = "2026-10-25";
const MON = "2026-10-26";
const WED = "2026-10-28";

const COMPANY_FIVE_DAY: WeekOffRuleRow = {
  team_id: null,
  week_off_pattern: "five_day",
  custom_week_off_days: null,
};

describe("resolveWeekOff: pattern math", () => {
  const nobody = { team_id: null };

  it("five_day: Saturday and Sunday are week-offs, Monday to Friday are not", () => {
    const rules = [COMPANY_FIVE_DAY];
    expect(resolveWeekOff(nobody, SAT_4TH, rules)).toBe(true);
    expect(resolveWeekOff(nobody, SUN, rules)).toBe(true);
    expect(resolveWeekOff(nobody, MON, rules)).toBe(false);
    expect(resolveWeekOff(nobody, WED, rules)).toBe(false);
  });

  it("six_day: Sunday only, Saturday is a working day", () => {
    const rules = [{ team_id: null, week_off_pattern: "six_day" }];
    expect(resolveWeekOff(nobody, SAT_4TH, rules)).toBe(false);
    expect(resolveWeekOff(nobody, SUN, rules)).toBe(true);
    expect(resolveWeekOff(nobody, MON, rules)).toBe(false);
  });

  it("custom with Sunday only ([0]) behaves like a Sunday-only pattern", () => {
    const rules = [
      { team_id: null, week_off_pattern: "custom", custom_week_off_days: [0] },
    ];
    expect(resolveWeekOff(nobody, SAT_4TH, rules)).toBe(false);
    expect(resolveWeekOff(nobody, SUN, rules)).toBe(true);
  });

  it("alternate_saturday: 2nd and 4th Saturdays and all Sundays are off", () => {
    const rules = [{ team_id: null, week_off_pattern: "alternate_saturday" }];
    expect(resolveWeekOff(nobody, SAT_1ST, rules)).toBe(false);
    expect(resolveWeekOff(nobody, SAT_2ND, rules)).toBe(true);
    expect(resolveWeekOff(nobody, SAT_4TH, rules)).toBe(true);
    expect(resolveWeekOff(nobody, SUN, rules)).toBe(true);
    expect(resolveWeekOff(nobody, MON, rules)).toBe(false);
  });

  it("custom: arbitrary weekdays from the configured list", () => {
    const rules = [
      {
        team_id: null,
        week_off_pattern: "custom",
        custom_week_off_days: [1, 3],
      },
    ];
    expect(resolveWeekOff(nobody, MON, rules)).toBe(true);
    expect(resolveWeekOff(nobody, WED, rules)).toBe(true);
    expect(resolveWeekOff(nobody, SUN, rules)).toBe(false);
    expect(resolveWeekOff(nobody, SAT_4TH, rules)).toBe(false);
  });
});

describe("resolveWeekOffRule: which pattern applies", () => {
  const COMPANY_SIX = { team_id: null, week_off_pattern: "six_day" };
  const TEAM_SALES = { team_id: "t-sales", week_off_pattern: "five_day" };

  it("a team row overrides the company default", () => {
    const rule = resolveWeekOffRule("t-sales", [COMPANY_SIX, TEAM_SALES]);
    expect(rule.pattern).toBe("five_day");
    expect(rule.source).toBe("team");
  });

  it("an employee whose team has no row gets the company default and it says so", () => {
    const rule = resolveWeekOffRule("t-ops", [COMPANY_SIX, TEAM_SALES]);
    expect(rule.pattern).toBe("six_day");
    expect(rule.source).toBe("company_default");
  });

  it("an employee with no team gets the company default", () => {
    const rule = resolveWeekOffRule(null, [COMPANY_SIX, TEAM_SALES]);
    expect(rule.pattern).toBe("six_day");
    expect(rule.source).toBe("company_default");
  });

  it("a team row with no pattern inherits the company pattern", () => {
    const rule = resolveWeekOffRule("t-ops", [
      COMPANY_SIX,
      { team_id: "t-ops", week_off_pattern: null },
    ]);
    expect(rule.pattern).toBe("six_day");
    expect(rule.source).toBe("company_default");
  });

  it("with no rules configured at all, the built-in five-day week applies", () => {
    const rule = resolveWeekOffRule(null, []);
    expect(rule.pattern).toBe("five_day");
    expect(rule.source).toBe("built_in_default");
    expect(resolveWeekOff({ team_id: null }, SAT_4TH, [])).toBe(true);
    expect(resolveWeekOff({ team_id: null }, MON, [])).toBe(false);
  });

  it("a custom team pattern without its own day list uses the company list", () => {
    const rules = [
      {
        team_id: null,
        week_off_pattern: "custom",
        custom_week_off_days: [1, 3],
      },
      {
        team_id: "t-ops",
        week_off_pattern: "custom",
        custom_week_off_days: null,
      },
    ];
    expect(resolveWeekOff({ team_id: "t-ops" }, MON, rules)).toBe(true);
    expect(resolveWeekOff({ team_id: "t-ops" }, SUN, rules)).toBe(false);
  });

  it("the company day test ignores team rows", () => {
    const test = companyWeekOffTest([
      COMPANY_SIX,
      { team_id: "t-sales", week_off_pattern: "five_day" },
    ]);
    expect(test(SAT_4TH)).toBe(false);
    expect(test(SUN)).toBe(true);
  });
});

describe("week-off resolver feeds attendance and leave helpers", () => {
  const TODAY = "2026-10-29";

  it("unmarked past working days follow the resolved pattern", () => {
    const fiveDay = countUnmarkedPastWorkingDays("2026-10", [], TODAY);
    const sixDay = countUnmarkedPastWorkingDays(
      "2026-10",
      [],
      TODAY,
      companyWeekOffTest([{ team_id: null, week_off_pattern: "six_day" }]),
    );
    // Oct 1 to 28: 28 days. Five-day drops 8 weekend days; six-day drops 4 Sundays.
    expect(fiveDay).toBe(20);
    expect(sixDay).toBe(24);
  });

  it("the rolling timeline shows WO only on the resolved week-off", () => {
    const sat = new Date(2026, 9, 24);
    const sixDay = companyWeekOffTest([
      { team_id: null, week_off_pattern: "six_day" },
    ]);
    expect(formatRollingDayCode(sat, SAT_4TH, TODAY, null, sixDay)).toBe("·");
    expect(formatRollingDayCode(sat, SAT_4TH, TODAY, null)).toBe("WO");
  });

  it("leave working days count Saturdays under a six-day pattern", () => {
    // Sat 24 to Mon 26
    expect(calculateLeaveWorkingDays(SAT_4TH, MON)).toBe(1);
    const sixDay = companyWeekOffTest([
      { team_id: null, week_off_pattern: "six_day" },
    ]);
    expect(calculateLeaveWorkingDays(SAT_4TH, MON, [], sixDay)).toBe(2);
  });

  it("leave validation uses the resolved pattern and keeps the 30-day cap", () => {
    const sixDay = companyWeekOffTest([
      { team_id: null, week_off_pattern: "six_day" },
    ]);
    const result = validateLeaveApplication({
      startDate: SAT_4TH,
      endDate: SUN,
      codeId: "cl-1",
      today: "2026-10-20",
      isWeekOffDay: sixDay,
    });
    expect(result.valid).toBe(true);
    expect(result.workingDays).toBe(1);

    const overCap = validateLeaveApplication({
      startDate: "2026-11-01",
      endDate: "2026-12-05",
      codeId: "cl-1",
      today: "2026-10-20",
      isWeekOffDay: sixDay,
    });
    expect(overCap.errors.rangeCap).toBeDefined();
  });
});

describe("checkPunchBounds", () => {
  const bounds = { joinDate: "2026-10-05", lastWorkingDay: "2026-10-20" };

  it("refuses a punch before the join date with a clear message", () => {
    const r = checkPunchBounds("2026-10-04", bounds);
    expect(r.allowed).toBe(false);
    if (!r.allowed) expect(r.message).toContain("join date (2026-10-05)");
  });

  it("allows a punch on the join date and on the last working day", () => {
    expect(checkPunchBounds("2026-10-05", bounds).allowed).toBe(true);
    expect(checkPunchBounds("2026-10-20", bounds).allowed).toBe(true);
  });

  it("refuses a punch after the last working day with a clear message", () => {
    const r = checkPunchBounds("2026-10-21", bounds);
    expect(r.allowed).toBe(false);
    if (!r.allowed)
      expect(r.message).toContain("last working day (2026-10-20)");
  });

  it("has no upper bound while the employee has no last working day", () => {
    expect(
      checkPunchBounds("2030-01-01", {
        joinDate: "2026-10-05",
        lastWorkingDay: null,
      }).allowed,
    ).toBe(true);
  });

  it("has no lower bound when the join date is missing", () => {
    expect(checkPunchBounds("2001-01-01", { joinDate: null }).allowed).toBe(
      true,
    );
  });
});
