import { describe, expect, it } from "bun:test";

import {
  canReachPath,
  canViewPilotReconciliation,
  getManageHubs,
  getNavForRole,
} from "@/lib/nav";
import { getAllowedRoutesForRoles } from "@/lib/command-palette";
import {
  compareReconciliation,
  probableCauses,
  reconciliationToCsv,
  type ReconContext,
  type ReconEmployee,
  type ReconPayslip,
  type ReconRow,
} from "@/lib/pilot-reconciliation";
import { parseCsvText } from "@/lib/balances-import";
import { parseProcessFile } from "@/lib/pilot-reconciliation-file";
import type { Role } from "@/lib/roles";

/*
 * Period 2026-09-01 (Tuesday) to 2026-09-30. Five-day week: weekend days are
 * 5,6,12,13,19,20,26,27 = 8 days. One company-wide holiday, Monday 14 September.
 */
const RUN = {
  period_start: "2026-09-01",
  period_end: "2026-09-30",
  team_id: null,
};

function emp(p: Partial<ReconEmployee> & { id: string }): ReconEmployee {
  return {
    name: p.id,
    employee_code: null,
    email: `${p.id}@example.com`,
    team_id: "t1",
    location_id: "loc1",
    join_date: "2020-01-01",
    last_working_day: null,
    exit_date: null,
    deleted_at: null,
    is_archived: false,
    ...p,
  };
}

const employees: ReconEmployee[] = [
  emp({
    id: "e1",
    name: "Asha",
    employee_code: "A001",
    email: "asha@example.com",
  }),
  emp({ id: "e2", name: "Bala", employee_code: "A002" }),
  emp({
    id: "e3",
    name: "Chitra",
    employee_code: "A003",
    join_date: "2026-09-16",
  }),
  emp({
    id: "e4",
    name: "Dev",
    employee_code: "A004",
    email: "dev@example.com",
  }),
  emp({ id: "e5", name: "Esha", employee_code: "A005" }),
  emp({ id: "e6", name: "Farid", employee_code: "A006" }),
  emp({ id: "e7", name: "Gita", employee_code: "A007" }),
  emp({
    id: "e10",
    name: "Old Hand",
    employee_code: "A010",
    deleted_at: "2026-08-01T00:00:00Z",
  }),
  emp({
    id: "e11",
    name: "Late Joiner",
    employee_code: "A011",
    join_date: "2026-10-05",
  }),
  emp({
    id: "e12",
    name: "Gone Early",
    employee_code: "A012",
    last_working_day: "2026-08-20",
  }),
];

const slip = (
  id: string,
  payable: number,
  lop: number,
  net: number,
): ReconPayslip => ({
  employee_id: id,
  employee_name: id,
  payable_days: payable,
  loss_of_pay_days: lop,
  net_pay: net,
});

const payslips: ReconPayslip[] = [
  slip("e1", 30, 0, 50000),
  slip("e2", 28, 2, 46000),
  slip("e3", 15, 0, 25000),
  slip("e4", 30, 0, 40000),
  slip("e5", 30, 0, 30000),
  slip("e6", 30, 0, 35000),
  slip("e7", 30, 0, 38000),
];

const ctx: ReconContext = {
  asOf: "2026-09-30",
  holidays: [
    { date: "2026-09-14", is_optional: false, location_id: null },
    // A holiday of another office: must not count for loc1 employees.
    { date: "2026-09-21", is_optional: false, location_id: "loc9" },
  ],
  weekOffRules: [{ team_id: null, week_off_pattern: "five_day" }],
  leaveWithoutPay: [{ employee_id: "e7", date: "2026-09-10" }],
  markedDays: [],
  overrides: [{ employee_id: "e3", kind: "missing_salary" }],
};

const CSV = [
  "Employee Code,Email,Payable Days,LOP Days,Net Pay,Notes",
  "a001,,30,0,50000.50,matches",
  "A002,,29,2,46000,",
  'A003,,30,,,"joined mid month, paid full"',
  ',DEV@EXAMPLE.COM,30,0,"40,005.00",',
  "A006,,30,0,35000,first",
  "A006,,30,0,35000,second",
  "A007,,30,1,38000,",
  "A009,,30,0,1000,not in app",
  "A010,,30,0,1000,",
  "A011,,30,0,1000,",
  "A012,,0,0,0,",
].join("\r\n");

function run(netTolerance?: number) {
  const parsed = parseProcessFile(CSV);
  expect(parsed.errors).toEqual([]);
  return compareReconciliation({
    run: RUN,
    payslips,
    employees,
    fileRows: parsed.rows,
    ...(netTolerance === undefined ? {} : { netTolerance }),
    ctx,
  });
}

const rowFor = (rows: ReconRow[], code: string) =>
  rows.find((r) => r.employeeCode === code)!;

describe("parseCsvText", () => {
  it("handles a BOM, CRLF, quoted commas, escaped quotes and quoted newlines", () => {
    const text = '﻿a,b\r\n"x, y","say ""hi"""\r\n"line1\nline2",z';
    expect(parseCsvText(text)).toEqual([
      ["a", "b"],
      ["x, y", 'say "hi"'],
      ["line1\nline2", "z"],
    ]);
  });
});

describe("parseProcessFile", () => {
  it("accepts header aliases, strips thousands separators and reads optional columns", () => {
    const p = parseProcessFile(
      '﻿Emp ID,Paid Days,Net Salary\r\nA1,29.5,"1,23,456.50"\r\n',
    );
    expect(p.errors).toEqual([]);
    expect(p.rows).toHaveLength(1);
    expect(p.rows[0]).toMatchObject({
      employeeCode: "A1",
      payableDays: 29.5,
      lopDays: null,
      netPay: 123456.5,
      line: 2,
    });
  });

  it("reports missing columns and bad rows without throwing", () => {
    expect(parseProcessFile("name,days\nA,1").errors).toHaveLength(2);
    expect(parseProcessFile("").errors).toEqual(["The file is empty."]);
    const p = parseProcessFile(
      "employee_code,payable_days\n,30\nA1,abc\nA2,30\n",
    );
    expect(p.rows.map((r) => r.employeeCode)).toEqual(["A2"]);
    expect(p.errors).toHaveLength(2);
    expect(p.errors[0]).toContain("Row 2");
    expect(p.errors[1]).toContain("Row 3");
  });
});

describe("compareReconciliation (hand-counted fixture)", () => {
  it("assigns every status and counts them", () => {
    const { rows, summary } = run();
    // Hand count: 7 payslips; 10 file groups (A006 twice is one group).
    // match: A001. differs: A002, A003, A004 (net), A007. missing in file: A005.
    // missing in app: A009, A010, A011, A012. duplicate: A006.
    expect(summary).toMatchObject({
      total: 11,
      match: 1,
      differs: 4,
      missing_in_file: 1,
      missing_in_app: 4,
      duplicate_in_file: 1,
    });
    expect(rowFor(rows, "A001").status).toBe("match");
    expect(rowFor(rows, "A002").status).toBe("differs");
    expect(rowFor(rows, "A005").status).toBe("missing_in_file");
    expect(rowFor(rows, "A006").status).toBe("duplicate_in_file");
    // Absolute payable-day difference over rows that differ: 1 + 15 + 0 + 0.
    expect(summary.totalAbsDiffDays).toBe(16);
  });

  it("matches codes case-insensitively and emails case-insensitively", () => {
    const { rows } = run();
    expect(rowFor(rows, "A001").employeeId).toBe("e1");
    expect(rowFor(rows, "A004").employeeId).toBe("e4");
  });

  it("applies the net pay tolerance: 0.50 passes at Rs 1, 5.00 does not", () => {
    const a001 = rowFor(run().rows, "A001");
    expect(a001.status).toBe("match");
    expect(a001.netDiff).toBe(0.5);
    const a004 = rowFor(run().rows, "A004");
    expect(a004.status).toBe("differs");
    expect(a004.differing).toEqual(["net pay"]);
    expect(a004.netDiff).toBe(5);
    expect(a004.hints[0]).toBe(
      "Payable days and LOP days match; only net pay differs.",
    );
    expect(rowFor(run(10).rows, "A004").status).toBe("match");
    expect(rowFor(run(0).rows, "A001").status).toBe("differs");
  });

  it("flags differing payable days and LOP days separately", () => {
    const { rows } = run();
    expect(rowFor(rows, "A002").differing).toEqual(["payable days"]);
    expect(rowFor(rows, "A002").payableDiff).toBe(1);
    expect(rowFor(rows, "A007").differing).toEqual(["LOP days"]);
    expect(rowFor(rows, "A007").lopDiff).toBe(1);
  });

  it("treats a payable difference of exactly 0.01 as equal and 0.02 as different", () => {
    const base = {
      run: RUN,
      payslips: [slip("e1", 30, 0, 100)],
      employees,
      ctx,
    };
    const at = (days: number) =>
      compareReconciliation({
        ...base,
        fileRows: [
          {
            line: 2,
            employeeCode: "A001",
            email: "",
            payableDays: days,
            lopDays: null,
            netPay: null,
            notes: "",
          },
        ],
      }).rows[0]!.status;
    expect(at(30.01)).toBe("match");
    expect(at(30.02)).toBe("differs");
  });

  it("explains why a file row has no payslip", () => {
    const { rows } = run();
    expect(rowFor(rows, "A009").detail).toBe(
      "No employee in the app has this code or email.",
    );
    expect(rowFor(rows, "A010").detail).toBe(
      "The employee exists but is archived.",
    );
    expect(rowFor(rows, "A011").detail).toContain(
      "joined on 2026-10-05, after the period ended",
    );
    expect(rowFor(rows, "A012").detail).toContain(
      "left on 2026-08-20, before the period started",
    );
  });

  it("reports duplicate file rows once, with their record numbers, and does not compare them", () => {
    const dup = rowFor(run().rows, "A006");
    expect(dup.lines).toEqual([6, 7]);
    expect(dup.payableDiff).toBeNull();
    expect(dup.fileNotes).toBe("first; second");
  });

  it("sorts the largest gap first", () => {
    const { rows } = run();
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i - 1]!.sortWeight).toBeGreaterThanOrEqual(
        rows[i]!.sortWeight,
      );
    }
    const order = rows.map((r) => r.employeeCode);
    expect(order.indexOf("A003")).toBeLessThan(order.indexOf("A002"));
  });
});

describe("probable cause hints", () => {
  it("names a joiner inside the period and the override on the run", () => {
    const a003 = rowFor(run().rows, "A003");
    expect(a003.hints[0]).toBe(
      "Joined on 2026-09-16, inside the pay period (2026-09-01 to 2026-09-30).",
    );
    expect(
      a003.hints.some(
        (h) => h.includes("1 payroll override") && h.includes("missing_salary"),
      ),
    ).toBe(true);
    expect(a003.fileNotes).toBe("joined mid month, paid full");
  });

  it("names a company holiday that fits a one-day difference, using the employee's own calendar", () => {
    const a002 = rowFor(run().rows, "A002");
    const holiday = a002.hints.find((h) => h.includes("company holiday"));
    expect(holiday).toContain("1 company holiday falls");
    expect(holiday).toContain("2026-09-14");
    expect(holiday).not.toContain("2026-09-21");
  });

  it("names approved leave without pay", () => {
    const a007 = rowFor(run().rows, "A007");
    expect(
      a007.hints.some(
        (h) =>
          h.includes("1 approved leave-without-pay day") &&
          h.includes("2026-09-10"),
      ),
    ).toBe(true);
  });

  it("names working days with no attendance and says so when nothing fits", () => {
    const employee = employees[1]!;
    const none: ReconContext = {
      ...ctx,
      asOf: "2026-08-31",
      holidays: [],
      weekOffRules: [
        { team_id: null, week_off_pattern: "custom", custom_week_off_days: [] },
      ],
      leaveWithoutPay: [],
      overrides: [],
    };
    const base = {
      run: RUN,
      employee,
      payableDiff: 3,
      lopDiffers: false,
      netDiffers: false,
    };
    expect(probableCauses({ ...base, ctx: none })).toEqual([
      "No cause found in the holiday, week-off, leave, attendance or override data. This needs a manual check.",
    ]);
    const unmarked = probableCauses({
      ...base,
      ctx: { ...none, asOf: "2026-09-30" },
    });
    expect(unmarked[0]).toContain(
      "30 working days with no attendance entry or work session",
    );
    const marked = probableCauses({
      ...base,
      ctx: {
        ...none,
        asOf: "2026-09-30",
        markedDays: Array.from({ length: 30 }, (_, i) => ({
          employee_id: employee.id,
          date: `2026-09-${String(i + 1).padStart(2, "0")}`,
        })),
      },
    });
    expect(marked[0]).toContain("No cause found");
  });

  it("names a leaver inside the period", () => {
    const hints = probableCauses({
      run: RUN,
      employee: emp({ id: "x", last_working_day: "2026-09-20" }),
      ctx,
      payableDiff: 10,
      lopDiffers: false,
      netDiffers: false,
    });
    expect(hints[0]).toBe("Last day was 2026-09-20, inside the pay period.");
  });
});

describe("reconciliationToCsv", () => {
  it("escapes formula starts, commas and quotes in text and keeps numbers numeric", () => {
    const rows = run().rows;
    const evil: ReconRow = {
      ...rowFor(rows, "A002"),
      name: '=HYPERLINK("x")',
      fileNotes: 'said "hi", left',
      hints: [],
      detail: "",
    };
    const csv = reconciliationToCsv([evil]);
    const [header, line] = csv.split("\n");
    expect(header).toContain("Payable days difference (file minus app)");
    expect(line).toContain('"\'=HYPERLINK(""x"")"');
    expect(line).toContain('"said ""hi"", left"');
    expect(line.startsWith("Differs,A002,")).toBe(true);
    const negative = reconciliationToCsv([
      { ...evil, payableDiff: -2, name: "N" },
    ]);
    expect(negative.split("\n")[1]).toContain(",-2,");
  });

  it("exports one line per row plus the header", () => {
    const { rows } = run();
    expect(reconciliationToCsv(rows).split("\n")).toHaveLength(rows.length + 1);
  });
});

describe("access: only payroll.run holders at org scope", () => {
  const hr: Role[] = ["hr_admin"];
  const others: Role[][] = [
    ["employee"],
    ["team_lead"],
    ["manager"],
    ["admin"],
  ];

  it("lets HR reach the page, the nav entry, the hub link and the palette entry", () => {
    expect(canViewPilotReconciliation(hr)).toBe(true);
    expect(canReachPath(hr, "/pilot-reconciliation")).toBe(true);
    const payroll = getNavForRole(hr).find((i) => i.to === "/payroll-runs");
    expect(payroll?.children?.map((c) => c.to)).toContain(
      "/pilot-reconciliation",
    );
    const hub = getManageHubs(hr).find((h) => h.id === "payroll");
    expect(hub?.links.map((l) => l.to)).toContain("/pilot-reconciliation");
    expect(getAllowedRoutesForRoles(hr).map((r) => r.path)).toContain(
      "/pilot-reconciliation",
    );
  });

  it("keeps everyone else out of the page, nav, hubs and palette", () => {
    for (const roles of others) {
      expect(canViewPilotReconciliation(roles)).toBe(false);
      expect(canReachPath(roles, "/pilot-reconciliation")).toBe(false);
      const flat = getNavForRole(roles).flatMap((i) => [
        i.to,
        ...(i.children ?? []).map((c) => c.to),
      ]);
      expect(flat).not.toContain("/pilot-reconciliation");
      for (const hub of getManageHubs(roles)) {
        expect(hub.links.map((l) => l.to)).not.toContain(
          "/pilot-reconciliation",
        );
      }
      expect(getAllowedRoutesForRoles(roles).map((r) => r.path)).not.toContain(
        "/pilot-reconciliation",
      );
    }
  });
});
