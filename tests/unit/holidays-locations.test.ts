/**
 * WP 6.8: holiday calendars per location. An employee's holidays on a date are the union of the
 * all-location rows (location_id null) and the rows for their own location.
 */
import { describe, expect, it } from "bun:test";
import {
  holidayDatesForEmployee,
  holidayFingerprintEntries,
  holidaysForEmployee,
  payrollCalendarForEmployee,
} from "@/lib/holidays";
import { calculateLeaveWorkingDays } from "@/lib/leave-application";
import { addDaysIso } from "@/lib/timezone";
import { computeInputFingerprint } from "@/lib/payroll-run";
import { computePayslip, DEFAULT_RULE, isWeekOff } from "@/lib/payroll";
import { filterTodayRoster } from "@/lib/today-roster";
import { attendanceExceptions } from "@/lib/hr-reports";
import {
  defaultLocation,
  resolveLocationByCode,
  validateLocationFields,
  type Location,
} from "@/lib/locations";

const HO = "11111111-1111-4111-8111-111111111111";
const BLR = "22222222-2222-4222-8222-222222222222";

const holidays = [
  { date: "2026-09-02", is_optional: false, location_id: null },
  { date: "2026-09-14", is_optional: false, location_id: BLR },
  { date: "2026-09-21", is_optional: true, location_id: null },
];

describe("holidaysForEmployee", () => {
  it("returns the all-location rows plus the own location", () => {
    expect(holidaysForEmployee(holidays, BLR).map((h) => h.date)).toEqual([
      "2026-09-02",
      "2026-09-14",
      "2026-09-21",
    ]);
    expect(holidaysForEmployee(holidays, HO).map((h) => h.date)).toEqual([
      "2026-09-02",
      "2026-09-21",
    ]);
  });

  it("gives an employee with no location only the all-location rows", () => {
    expect(holidaysForEmployee(holidays, null).length).toBe(2);
    expect(holidaysForEmployee(holidays, undefined).length).toBe(2);
  });

  it("unions an all-location row and a location row on the same date", () => {
    const both = [
      { date: "2026-10-02", location_id: null },
      { date: "2026-10-02", location_id: BLR },
    ];
    expect(holidaysForEmployee(both, BLR).length).toBe(2);
    expect(holidaysForEmployee(both, HO).length).toBe(1);
  });

  it("drops optional holidays from the date set unless asked", () => {
    expect([...holidayDatesForEmployee(holidays, BLR)].sort()).toEqual([
      "2026-09-02",
      "2026-09-14",
    ]);
    expect(
      holidayDatesForEmployee(holidays, HO, { includeOptional: true }).has(
        "2026-09-21",
      ),
    ).toBe(true);
  });

  it("keeps single-office fingerprints unchanged and tags location rows", () => {
    expect(holidayFingerprintEntries([holidays[0]!])).toEqual(["2026-09-02"]);
    expect(holidayFingerprintEntries([holidays[1]!])).toEqual([
      `${BLR}:2026-09-14`,
    ]);
  });
});

function monthDates(start: string, end: string): string[] {
  const out: string[] = [];
  for (let d = start; d <= end; d = addDaysIso(d, 1)) out.push(d);
  return out;
}

describe("payroll: two offices, different holidays on the same date", () => {
  const periodDates = monthDates("2026-09-01", "2026-09-30");
  const mandatory = holidays.filter((h) => !h.is_optional);

  function payslipFor(locationId: string) {
    const holidayDates = holidayDatesForEmployee(mandatory, locationId);
    // Present on every weekday that is not a holiday of any office; nothing is marked on
    // 14 September, so a person whose office does not close that day is absent.
    const marked = new Set<string>();
    const present: string[] = [];
    for (const d of periodDates) {
      if (isWeekOff(d) || d === "2026-09-02" || d === "2026-09-14") continue;
      marked.add(d);
      present.push("P");
    }
    const calendar = payrollCalendarForEmployee({
      periodDates,
      start: "2026-09-01",
      countUntil: "2026-09-30",
      markedDates: marked,
      holidayDates,
      isWeekOff: (d) => isWeekOff(d),
    });
    const breakdown = computePayslip({
      approvedCodes: [...present, ...calendar.implicitCodes],
      scopedDays: 30,
      baseSalary: 30000,
      rule: DEFAULT_RULE,
      fullPeriod: true,
      calendarDaysInPeriod: 30,
      workingDaysInPeriod: calendar.workingDaysInPeriod,
    });
    return { calendar, breakdown };
  }

  it("gives the Bengaluru employee the extra holiday and different payable days", () => {
    const ho = payslipFor(HO);
    const blr = payslipFor(BLR);

    expect(ho.calendar.implicitCodes.filter((c) => c === "PH").length).toBe(1);
    expect(blr.calendar.implicitCodes.filter((c) => c === "PH").length).toBe(2);
    // 14 September is a working day for Head Office (absent, unmarked) and a holiday in Bengaluru.
    expect(ho.calendar.workingDaysInPeriod).toBe(
      blr.calendar.workingDaysInPeriod + 1,
    );
    expect(blr.breakdown.payable_days).toBe(ho.breakdown.payable_days + 1);
  });

  it("is unchanged for a single office (no location rows)", () => {
    const rows = [{ date: "2026-09-02", location_id: null }];
    expect([...holidayDatesForEmployee(rows, HO)]).toEqual([
      ...holidayDatesForEmployee(rows, BLR),
    ]);
  });
});

describe("leave day counting uses the employee calendar", () => {
  it("counts a location-only holiday for that location only", () => {
    // Monday 14 September to Friday 18 September 2026
    const forHo = [...holidayDatesForEmployee(holidays, HO)];
    const forBlr = [...holidayDatesForEmployee(holidays, BLR)];
    expect(calculateLeaveWorkingDays("2026-09-14", "2026-09-18", forHo)).toBe(
      5,
    );
    expect(calculateLeaveWorkingDays("2026-09-14", "2026-09-18", forBlr)).toBe(
      4,
    );
  });
});

describe("fingerprint reacts to location holidays and employee location", () => {
  const emp = (loc: string) => ({
    id: "e1",
    base_salary: 1,
    join_date: "2026-01-01",
    team_id: null,
    location_id: loc,
  });
  it("changes when a location-specific holiday is added", async () => {
    const base = await computeInputFingerprint([], [emp(HO)], ["2026-09-02"]);
    const withLoc = await computeInputFingerprint(
      [],
      [emp(HO)],
      ["2026-09-02", `${BLR}:2026-09-14`],
    );
    expect(withLoc).not.toBe(base);
  });
  it("changes when an employee moves location once location holidays exist", async () => {
    const h = [`${BLR}:2026-09-14`];
    const a = await computeInputFingerprint([], [emp(HO)], h);
    const b = await computeInputFingerprint([], [emp(BLR)], h);
    expect(a).not.toBe(b);
  });
  it("sees an employee location change even with no location holiday (PT)", async () => {
    const a = await computeInputFingerprint([], [emp(HO)], ["2026-09-02"]);
    const b = await computeInputFingerprint([], [emp(BLR)], ["2026-09-02"]);
    expect(a).not.toBe(b);
  });
});

describe("attendance and roster screens use the employee calendar", () => {
  type RosterEmployee = Parameters<
    typeof filterTodayRoster
  >[0]["employees"][number];

  const employee = (id: string, location_id: string) =>
    ({
      id,
      user_id: id,
      name: id,
      email: `${id}@x.test`,
      team_id: null,
      location_id,
      join_date: "2026-01-01",
      active: true,
      status: "active",
      phone_number: null,
      employee_code: id,
      reporting_manager_id: null,
      skip_level_manager_id: null,
      hr_contact_id: null,
    }) as RosterEmployee;

  it("shows the holiday only for people at the location that has it", () => {
    const roster = filterTodayRoster({
      employees: [employee("ho", HO), employee("blr", BLR)],
      today: "2026-09-14",
      entries: [],
      codes: [],
      holidays: [{ date: "2026-09-14", location_id: BLR }],
    });
    const kind = (id: string) =>
      roster.statuses.find((s) => s.employee.id === id)?.kind;
    expect(kind("blr")).toBe("holiday");
    expect(kind("ho")).toBe("unmarked");
  });

  it("counts working days per location in the HR exceptions report", () => {
    const person = (id: string, location_id: string) => ({
      id,
      name: id,
      employee_code: id,
      team_id: null,
      location_id,
      classification: "full_time",
      offboarding_status: "active",
      join_date: "2026-01-01",
      last_working_day: null,
      exit_date: null,
    });
    const rows = attendanceExceptions({
      month: "2026-09",
      asOf: "2026-09-30",
      employees: [person("ho", HO), person("blr", BLR)],
      teams: [],
      entries: [],
      sessions: [],
      holidays: [{ date: "2026-09-14", is_optional: false, location_id: BLR }],
      weekOffRules: [],
    });
    const working = (id: string) =>
      rows.find((r) => r.employeeId === id)?.workingDays ?? 0;
    expect(working("ho")).toBe(working("blr") + 1);
  });
});

describe("location helpers", () => {
  const locs: Location[] = [
    {
      id: HO,
      name: "Head Office",
      code: "HO",
      city: "",
      state: "",
      active: true,
    },
    {
      id: BLR,
      name: "Bengaluru",
      code: "BLR",
      city: "Bengaluru",
      state: "KA",
      active: true,
    },
    { id: "x", name: "Old", code: "OLD", city: "", state: "", active: false },
  ];
  it("matches a bulk-upload code case-insensitively and defaults when blank", () => {
    expect(resolveLocationByCode("blr", locs, HO)).toEqual({ locationId: BLR });
    expect(resolveLocationByCode("", locs, HO)).toEqual({ locationId: HO });
    expect(resolveLocationByCode("zzz", locs, HO)).toHaveProperty("error");
    expect(resolveLocationByCode("old", locs, HO)).toHaveProperty("error");
  });
  it("picks Head Office as the default and validates fields", () => {
    expect(defaultLocation(locs)?.id).toBe(HO);
    expect(validateLocationFields({ name: " ", code: "A" })).not.toBeNull();
    expect(
      validateLocationFields({ name: "A", code: "bad code!" }),
    ).not.toBeNull();
    expect(validateLocationFields({ name: "A", code: "blr" })).toBeNull();
  });
});
