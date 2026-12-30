/**
 * Wave 3, item 1: Statutory Working Papers.
 * ECR, ESIC, PT and 24Q exports are working papers: no placeholder identifiers, refusal when a
 * UAN or ESI IP number is missing, PF members only in the ECR, the configured PF ceiling, whole
 * NCP days, employer ESI only where ESI was deducted, 24Q without a hard-coded standard deduction,
 * One-Time Earnings and Form 12B income in 24Q, and off-cycle F&F slips alongside regular ones.
 */
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  WORKING_PAPER_NAMES,
  buildEcrWorkingPaper,
  buildEsicWorkingPaper,
  buildForm24QWorkingPaper,
  form24QWorkingPaperCsv,
  isMissingIdentifier,
  loadPayslipsForRunAndStatutoryReports,
  mergeStatutorySlips,
  missingIdentifierMessage,
  ptWorkingPaperFilename,
  workingPaperFilename,
  type StatutoryEmployee,
} from "@/lib/payroll-reports.functions";
import { generateEpfEcrFile } from "@/lib/payroll-reports";
import { esiContribution } from "@/lib/payroll";

const ROOT = join(import.meta.dir, "..", "..");
const read = (...p: string[]) => readFileSync(join(ROOT, ...p), "utf8");

const emps = (list: StatutoryEmployee[]) =>
  new Map(list.map((e) => [e.id, e] as const));

describe("working paper names and file names", () => {
  it("calls every statutory export a working paper", () => {
    expect(WORKING_PAPER_NAMES).toEqual({
      ecr: "ECR working paper",
      esic: "ESIC working paper",
      pt: "PT working paper",
      form24q: "24Q working paper",
    });
    expect(workingPaperFilename("ecr", "2026-10-01")).toBe(
      "ecr_working_paper_2026-10.txt",
    );
    expect(workingPaperFilename("esic", "2026-10-01")).toBe(
      "esic_working_paper_2026-10.csv",
    );
    expect(workingPaperFilename("form24q", "2027-01-01")).toBe(
      "24q_working_paper_FY2026-27_Q4_2027-01.csv",
    );
    expect(ptWorkingPaperFilename("pt_return_maharashtra_2026-10.csv")).toBe(
      "pt_working_paper_maharashtra_2026-10.csv",
    );
    expect(ptWorkingPaperFilename("pt_needs_work_state_2026-10.csv")).toBe(
      "pt_needs_work_state_2026-10.csv",
    );
  });

  it("uses working-paper wording on screen", () => {
    const hook = read(
      "src",
      "features",
      "payroll",
      "hooks",
      "usePayrollExports.ts",
    );
    expect(hook).toContain("ECR working paper");
    expect(hook).toContain("ESIC working paper");
    expect(hook).toContain("PT working paper");
    expect(hook).toContain("24Q working paper");
    expect(hook).not.toContain("Exported EPFO ECR");
    expect(hook).not.toContain("Exported ESIC Return");
    expect(hook).not.toContain("Annexure-II");
  });

  it("has no placeholder identifiers or hard-coded rates left in the exports", () => {
    const src = read("src", "lib", "payroll-reports.functions.ts");
    expect(src).not.toContain("000000000000");
    expect(src).not.toContain("PANNOTAVBL");
    expect(src).not.toContain("6250");
    expect(src).not.toContain("15000");
    expect(src).not.toContain("21000");
    expect(src).not.toContain('"EMPLOYEE"');
  });
});

describe("missing identifiers", () => {
  it("treats blank and all-zero identifiers as missing", () => {
    expect(isMissingIdentifier(null)).toBe(true);
    expect(isMissingIdentifier("  ")).toBe(true);
    expect(isMissingIdentifier("000000000000")).toBe(true);
    expect(isMissingIdentifier("100200300400")).toBe(false);
  });

  it("names everyone who is missing it", () => {
    expect(missingIdentifierMessage("UAN", ["Asha", "Ravi"])).toBe(
      "2 people have no UAN: Asha, Ravi. Add it on their employee profile, then download again.",
    );
    expect(missingIdentifierMessage("ESI IP number", ["Asha"])).toContain(
      "1 person has no ESI IP number: Asha.",
    );
  });
});

describe("off-cycle F&F payslips", () => {
  it("are included alongside the regular slip, once, and never from another run", () => {
    const run = [
      { id: "s1", employee_id: "e1", payroll_run_id: "r1" },
      { id: "s2", employee_id: "e2", payroll_run_id: "r1" },
    ];
    const offCycle = [
      { id: "f1", employee_id: "e1", payroll_run_id: null }, // same person as s1
      { id: "s2", employee_id: "e2", payroll_run_id: "r1" }, // already in the run
      { id: "f3", employee_id: "e3", payroll_run_id: "r-other" }, // belongs elsewhere
    ];
    const merged = mergeStatutorySlips(run, offCycle, "r1");
    expect(merged.map((s) => s.id)).toEqual(["s1", "s2", "f1"]);
  });

  it("does not count an F&F slip twice when rows come back without ids", () => {
    const run = [
      { employee_id: "e1", payroll_run_id: "r1" },
      {
        employee_id: "e2",
        payroll_run_id: "r1",
        disbursement_channel: "off_cycle_settlement",
      },
    ];
    const offCycle = [
      {
        employee_id: "e2",
        payroll_run_id: "r1",
        disbursement_channel: "off_cycle_settlement",
      },
      {
        employee_id: "e3",
        payroll_run_id: null,
        disbursement_channel: "off_cycle_settlement",
      },
    ];
    const merged = mergeStatutorySlips(run, offCycle, "r1");
    expect(merged.map((s) => s.employee_id)).toEqual(["e1", "e2", "e3"]);
  });

  type FakeQuery = {
    _off: boolean;
    select(cols: string): FakeQuery;
    eq(col: string): FakeQuery;
    gte(): FakeQuery;
    lte(): { order(): { range(): Promise<unknown> } };
    order(): FakeQuery;
    range(): FakeQuery;
    then(res: (value: unknown) => unknown): Promise<unknown>;
  };

  it("loader asks for both and fails loudly when F&F slips can't be read", async () => {
    const calls: string[] = [];
    const db = {
      from: () => {
        const q: FakeQuery = {
          _off: false,
          select(cols: string) {
            calls.push(cols);
            return q;
          },
          eq(col: string) {
            if (col === "disbursement_channel") q._off = true;
            return q;
          },
          gte: () => q,
          lte() {
            const failed = { data: null, error: { message: "boom" } };
            return { order: () => ({ range: async () => failed }) };
          },
          order: () => q,
          range: () => q,
          then(res: (value: unknown) => unknown) {
            return Promise.resolve({
              data: [{ id: "s1", employee_id: "e1", payroll_run_id: "r1" }],
              error: null,
            }).then(res);
          },
        };
        return q;
      },
    };
    await expect(
      loadPayslipsForRunAndStatutoryReports(
        db as unknown as Parameters<
          typeof loadPayslipsForRunAndStatutoryReports
        >[0],
        "r1",
        "2026-10-01",
        "2026-10-31",
        "employee_id, gross_pay",
      ),
    ).rejects.toThrow("Failed to load F&F payslips.");
    expect(calls[0]).toContain("payroll_run_id");
    expect(calls[0]).toContain("disbursement_channel");
    expect(calls[0]).toContain("id");
  });
});

describe("ECR working paper", () => {
  const employees = emps([
    { id: "e1", name: "Asha", uan: "100200300400", is_pf_eligible: true },
    { id: "e2", name: "Ravi", uan: "100200300401", is_pf_eligible: false },
    {
      id: "e3",
      name: "Meena",
      uan: "100200300402",
      is_pf_eligible: true,
      pf_capped: false,
    },
    { id: "e4", name: "Kiran", uan: null, is_pf_eligible: true },
  ]);

  it("leaves out non-PF members and uses the configured PF ceiling", () => {
    const { records, missingUan } = buildEcrWorkingPaper({
      payslips: [
        {
          id: "a",
          employee_id: "e1",
          employee_name: "Asha",
          gross_pay: 40000,
          basic_wage: 20000,
          deduction_pf: 2160,
          loss_of_pay_days: 1.5,
        },
        {
          id: "b",
          employee_id: "e2",
          employee_name: "Ravi",
          gross_pay: 30000,
          basic_wage: 15000,
          deduction_pf: 0,
          loss_of_pay_days: 0,
        },
        {
          id: "c",
          employee_id: "e3",
          employee_name: "Meena",
          gross_pay: 60000,
          basic_wage: 30000,
          deduction_pf: 3600,
          loss_of_pay_days: 0.4,
        },
      ],
      employees,
      pfWageCeilingFor: () => 18000,
      daysInMonth: 31,
    });
    expect(missingUan).toEqual([]);
    expect(records.map((r) => r.memberName)).toEqual(["Asha", "Meena"]);
    const asha = records[0]!;
    expect(asha.epfWages).toBe(18000);
    expect(asha.epsWages).toBe(18000);
    expect(asha.edliWages).toBe(18000);
    expect(asha.eeShare).toBe(2160);
    expect(asha.epsShare).toBe(1499); // 8.33% of 18,000
    expect(asha.erShare).toBe(2160 - 1499);
    expect(asha.ncpDays).toBe(2);
    const meena = records[1]!;
    expect(meena.epfWages).toBe(30000); // uncapped PF
    expect(meena.epsWages).toBe(18000);
    expect(meena.ncpDays).toBe(0);
    for (const r of records) expect(Number.isInteger(r.ncpDays)).toBe(true);
    expect(generateEpfEcrFile(records)).not.toContain("000000000000");
  });

  it("treats a 0 ceiling as no ceiling", () => {
    const { records } = buildEcrWorkingPaper({
      payslips: [
        {
          id: "a",
          employee_id: "e1",
          gross_pay: 50000,
          basic_wage: 25000,
          deduction_pf: 3000,
          loss_of_pay_days: 0,
        },
      ],
      employees,
      pfWageCeilingFor: () => 0,
      daysInMonth: 30,
    });
    expect(records[0]!.epfWages).toBe(25000);
  });

  it("refuses rather than writing a placeholder UAN", () => {
    const { records, missingUan } = buildEcrWorkingPaper({
      payslips: [
        {
          id: "d",
          employee_id: "e4",
          employee_name: "Kiran",
          gross_pay: 20000,
          basic_wage: 10000,
          deduction_pf: 1200,
          loss_of_pay_days: 0,
          uan: "000000000000",
        },
      ],
      employees,
      pfWageCeilingFor: () => 15_000,
      daysInMonth: 30,
    });
    expect(records).toEqual([]);
    expect(missingUan).toEqual(["Kiran"]);
  });

  it("puts a regular and an F&F slip on one line, with NCP days within the month", () => {
    const { records } = buildEcrWorkingPaper({
      payslips: [
        {
          id: "a",
          employee_id: "e1",
          gross_pay: 20000,
          basic_wage: 10000,
          deduction_pf: 1200,
          loss_of_pay_days: 20,
        },
        {
          id: "f",
          employee_id: "e1",
          gross_pay: 5000,
          basic_wage: 2500,
          deduction_pf: 300,
          loss_of_pay_days: 15,
          disbursement_channel: "off_cycle_settlement",
        },
      ],
      employees,
      pfWageCeilingFor: () => 15_000,
      daysInMonth: 30,
    });
    expect(records).toHaveLength(1);
    expect(records[0]!.grossWages).toBe(25000);
    expect(records[0]!.epfWages).toBe(12500);
    expect(records[0]!.eeShare).toBe(1500);
    expect(records[0]!.ncpDays).toBe(30);
  });
});

describe("ESIC working paper", () => {
  const employees = emps([
    {
      id: "e1",
      name: "Asha",
      esi_number: "3100123456",
      is_esi_eligible: true,
      join_date: "2020-01-01",
      base_salary: 18000,
    },
    {
      id: "e2",
      name: "Ravi",
      esi_number: "3100123457",
      is_esi_eligible: true,
      join_date: "2020-01-01",
      base_salary: 30000,
    },
    {
      id: "e3",
      name: "Meena",
      esi_number: "3100123458",
      is_esi_eligible: true,
      join_date: "2020-01-01",
      base_salary: 25000,
    },
    {
      id: "e4",
      name: "Kiran",
      esi_number: null,
      is_esi_eligible: true,
      join_date: "2020-01-01",
      base_salary: 15000,
    },
    {
      id: "e5",
      name: "Dev",
      esi_number: "3100123459",
      is_esi_eligible: false,
      join_date: "2020-01-01",
      base_salary: 12000,
    },
  ]);
  // Meena earned 20,000 at the start of the period, then got a raise in November.
  const history = new Map([
    [
      "e3",
      [
        { effective_from: "2020-01-01", base_salary: 20000 },
        { effective_from: "2026-11-01", base_salary: 25000 },
      ],
    ],
  ]);

  it("decides coverage by the contractual wage at the start of the contribution period", () => {
    const { records, missingIp } = buildEsicWorkingPaper({
      payslips: [
        {
          id: "a",
          employee_id: "e1",
          employee_name: "Asha",
          gross_pay: 18000,
          deduction_esi: 135,
          payable_days: 30,
        },
        // Ravi's gross dipped below the ceiling this month, but his contractual wage is above it.
        {
          id: "b",
          employee_id: "e2",
          employee_name: "Ravi",
          gross_pay: 20000,
          deduction_esi: 0,
          payable_days: 20,
        },
        // Meena is still covered for the period after her raise.
        {
          id: "c",
          employee_id: "e3",
          employee_name: "Meena",
          gross_pay: 25000,
          deduction_esi: 187.5,
          payable_days: 30,
        },
        {
          id: "e",
          employee_id: "e5",
          employee_name: "Dev",
          gross_pay: 12000,
          deduction_esi: 0,
          payable_days: 30,
        },
      ],
      employees,
      periodEnd: "2026-12-31",
      esiWageCeilingFor: () => 21_000,
      salaryHistory: history,
    });
    expect(missingIp).toEqual([]);
    expect(records.map((r) => r.ipName)).toEqual(["Asha", "Meena"]);
    expect(records[0]!.employerContribution).toBe(585);
  });

  it("counts the employer share from coverage, not from the employee share (bug 13)", () => {
    // Covered, but no employee share was taken (for example a low-wage exemption or a manual
    // override). The employer share is still due on the wages paid, rounded up to the rupee.
    const { records } = buildEsicWorkingPaper({
      payslips: [
        {
          id: "a",
          employee_id: "e1",
          employee_name: "Asha",
          gross_pay: 4321,
          deduction_esi: 0,
          payable_days: 10,
        },
      ],
      employees,
      periodEnd: "2026-12-31",
      esiWageCeilingFor: () => 21_000,
      salaryHistory: new Map(),
    });
    expect(records).toHaveLength(1);
    expect(records[0]!.employeeContribution).toBe(0);
    // 3.25% of 4,321 = 140.4325 -> 141.
    expect(records[0]!.employerContribution).toBe(141);
  });

  it("rounds contributions up to the next rupee, and leaves an exact rupee alone", () => {
    expect(esiContribution(20000, 0.75)).toBe(150);
    expect(esiContribution(20000, 3.25)).toBe(650);
    expect(esiContribution(18001, 0.75)).toBe(136); // 135.0075
    expect(esiContribution(18001, 3.25)).toBe(586); // 585.0325
    expect(esiContribution(0, 3.25)).toBe(0);
    expect(esiContribution(-5, 0.75)).toBe(0);
  });

  it("has no employer share on a month with no wages", () => {
    const { records } = buildEsicWorkingPaper({
      payslips: [
        {
          id: "a",
          employee_id: "e1",
          employee_name: "Asha",
          gross_pay: 0,
          deduction_esi: 0,
          payable_days: 0,
        },
      ],
      employees,
      periodEnd: "2026-12-31",
      esiWageCeilingFor: () => 21_000,
      salaryHistory: new Map(),
    });
    expect(records).toHaveLength(1);
    expect(records[0]!.employeeContribution).toBe(0);
    expect(records[0]!.employerContribution).toBe(0);
    expect(records[0]!.reasonForZeroWorkingDays).toBe("Loss of pay / Leave");
  });

  it("refuses rather than writing a placeholder IP number", () => {
    const { records, missingIp } = buildEsicWorkingPaper({
      payslips: [
        {
          id: "d",
          employee_id: "e4",
          employee_name: "Kiran",
          gross_pay: 15000,
          deduction_esi: 112.5,
          payable_days: 30,
          esi_number: "00000000000000000",
        },
      ],
      employees,
      periodEnd: "2026-12-31",
      esiWageCeilingFor: () => 21_000,
      salaryHistory: new Map(),
    });
    expect(records).toEqual([]);
    expect(missingIp).toEqual(["Kiran"]);
  });

  it("reuses the contribution-period helper instead of a gross check", () => {
    const src = read("src", "lib", "payroll-reports.functions.ts");
    expect(src).toContain("esiContractualWageFor(");
    expect(src).not.toMatch(/gross_pay[^\n]*<=/);
  });
});

describe("24Q working paper", () => {
  const employees = emps([
    { id: "e1", name: "Asha", pan: "ABCDE1234F" },
    { id: "e2", name: "Ravi", pan: "VWXYZ9876A" },
    { id: "e3", name: "Meena", pan: null },
  ]);
  const payslips = [
    {
      id: "a",
      employee_id: "e1",
      employee_name: "Asha",
      gross_pay: 50000,
      deduction_pf: 1800,
      deduction_pt: 200,
      deduction_tds: 3000,
    },
    {
      id: "b",
      employee_id: "e2",
      employee_name: "Ravi",
      gross_pay: 50000,
      deduction_pf: 1800,
      deduction_pt: 200,
      deduction_tds: 2500,
    },
    {
      id: "c",
      employee_id: "e3",
      employee_name: "Meena",
      gross_pay: 30000,
      deduction_pf: 1800,
      deduction_pt: 200,
      deduction_tds: 0,
    },
    {
      id: "f",
      employee_id: "e3",
      employee_name: "Meena",
      gross_pay: 10000,
      deduction_pf: 600,
      deduction_pt: 0,
      deduction_tds: 500,
      disbursement_channel: "off_cycle_settlement",
    },
  ];
  const rows = buildForm24QWorkingPaper({
    payslips,
    employees,
    regimeByEmployee: new Map([
      ["e1", "old"],
      ["e2", "new"],
    ]),
    oneTimeCreditsByEmployee: new Map([["e2", 10000]]),
    previousByEmployee: new Map([
      ["e1", { previousGross: 300000, previousTds: 12000 }],
    ]),
  });

  it("has no standard deduction and counts PF and PT only under the old regime", () => {
    const asha = rows[0]!;
    expect(asha.regime).toBe("old");
    expect(asha.section16Deductions).toBe(200);
    expect(asha.chapterViaDeductions).toBe(1800);
    expect(asha.taxableIncome).toBe(50000 - 200 - 1800);
    const ravi = rows[1]!;
    expect(ravi.regime).toBe("new");
    expect(ravi.section16Deductions).toBe(0);
    expect(ravi.chapterViaDeductions).toBe(0);
  });

  it("adds One-Time Earning credits to salary", () => {
    const ravi = rows[1]!;
    expect(ravi.salaryPaid).toBe(50000);
    expect(ravi.oneTimeCredits).toBe(10000);
    expect(ravi.grossSalary).toBe(60000);
    expect(ravi.taxableIncome).toBe(60000);
  });

  it("shows Form 12B income in its own columns, not in this month's salary", () => {
    const asha = rows[0]!;
    expect(asha.previousEmployerGross).toBe(300000);
    expect(asha.previousEmployerTds).toBe(12000);
    expect(asha.grossSalary).toBe(50000);
    expect(rows[1]!.previousEmployerGross).toBe(0);
  });

  it("includes the F&F slip with the regular one, defaulting to the new regime", () => {
    expect(rows).toHaveLength(3);
    const meena = rows[2]!;
    expect(meena.regime).toBe("new");
    expect(meena.salaryPaid).toBe(40000);
    expect(meena.tdsDeducted).toBe(500);
  });

  it("leaves a missing PAN blank and says so, never a placeholder", () => {
    const csv = form24QWorkingPaperCsv("2026-27", "Q3", "2026-10", rows);
    expect(csv.split("\r\n")[0]).toContain("24Q working paper");
    expect(csv).toContain("not the filing");
    expect(csv).not.toContain("PANNOTAVBL");
    expect(csv).not.toContain("Standard");
    expect(csv).toContain(",Meena,New,");
    expect(csv).toContain("No PAN on file");
    expect(csv).toContain("Previous Employer Gross for the Year (Form 12B)");
  });

  it("reads the regime and Form 12B by the same financial-year key as their tables", () => {
    const src = read("src", "lib", "payroll-reports.functions.ts");
    expect(src).toContain("financialYearOf(run.period_start)");
    expect(src).toContain("loadPreviousEmployerIncome(");
    expect(src).toContain('.from("employee_tax_declarations")');
  });
});

describe("run summary", () => {
  it("passes One-Time Earnings to the summary totals", () => {
    const src = read("src", "lib", "payroll-reports.functions.ts");
    const fn = src.slice(
      src.indexOf("export const exportPayrollRunSummaryFn"),
      src.indexOf("export const exportEpfEcrFn"),
    );
    expect(fn).toContain("one_time_credits:");
    expect(fn).toContain("one_time_deductions:");
    expect(fn).toContain("listForRun(");
  });
});
