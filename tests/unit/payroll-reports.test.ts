import { describe, expect, it } from "bun:test";
import {
  generatePayrollRunSummary,
  calculatePayrollVariance,
  generateEpfEcrFile,
  generateEsicReturnCsv,
  generatePtReturnCsv,
  generateForm24QCsv,
  type EpfEcrRecord,
  type EsicReturnRecord,
  type PtReturnRecord,
  type Form24QRecord,
} from "@/lib/payroll-reports";

describe("Payroll Reporting & Analytics Engine", () => {
  const samplePayslips = [
    {
      gross_pay: 100000,
      basic_wage: 50000,
      hra: 25000,
      special_allowance: 25000,
      net_pay: 85300,
      deduction_pf: 6000, // 12% of 50k
      deduction_esi: 0,
      deduction_pt: 200,
      deduction_tds: 8000,
      deduction_other: 500,
    },
    {
      gross_pay: 20000,
      basic_wage: 10000,
      hra: 5000,
      special_allowance: 5000,
      net_pay: 18450,
      deduction_pf: 1200, // 12% of 10k
      deduction_esi: 150, // 0.75% of 20k
      deduction_pt: 200,
      deduction_tds: 0,
      deduction_other: 0,
    },
  ];

  describe("generatePayrollRunSummary", () => {
    it("aggregates all payroll components and derives Indian FY correctly", () => {
      const summary = generatePayrollRunSummary({
        payrollRunId: "run-apr-2026",
        periodStart: "2026-04-01",
        periodEnd: "2026-04-30",
        status: "finalized",
        finalizedAt: "2026-04-30T18:00:00Z",
        payslips: samplePayslips,
      });

      expect(summary.totalEmployees).toBe(2);
      expect(summary.totalGrossPay).toBe(120000);
      expect(summary.totalBasicWage).toBe(60000);
      expect(summary.totalHra).toBe(30000);
      expect(summary.totalSpecialAllowance).toBe(30000);
      expect(summary.totalNetPay).toBe(103750);
      expect(summary.totalDeductionPf).toBe(7200);
      expect(summary.totalDeductionEsi).toBe(150);
      expect(summary.totalDeductionPt).toBe(400);
      expect(summary.totalDeductionTds).toBe(8000);
      expect(summary.totalDeductionOther).toBe(500);

      // Employer contributions: PF (12% of basic 60k = 7200), ESI (3.25% of eligible gross 20k = 650)
      expect(summary.totalEmployerPf).toBe(7200);
      expect(summary.totalEmployerEsi).toBe(650);
      expect(summary.totalCostToCompany).toBe(120000 + 7200 + 650);

      // Indian Financial Year for April 2026
      expect(summary.financialYear).toBe("2026-2027");
    });

    it("derives previous year's FY for Jan/Feb/Mar runs", () => {
      const summary = generatePayrollRunSummary({
        payrollRunId: "run-feb-2026",
        periodStart: "2026-02-01",
        periodEnd: "2026-02-28",
        status: "finalized",
        payslips: samplePayslips,
      });

      expect(summary.financialYear).toBe("2025-2026");
    });
  });

  describe("calculatePayrollVariance", () => {
    it("computes variance deltas and detects high-swing anomalies", () => {
      const prior = generatePayrollRunSummary({
        payrollRunId: "run-mar-2026",
        periodStart: "2026-03-01",
        periodEnd: "2026-03-31",
        status: "finalized",
        payslips: samplePayslips, // totalGross = 120,000, 2 employees
      });

      const current = generatePayrollRunSummary({
        payrollRunId: "run-apr-2026",
        periodStart: "2026-04-01",
        periodEnd: "2026-04-30",
        status: "finalized",
        payslips: [
          ...samplePayslips,
          {
            gross_pay: 80000,
            basic_wage: 40000,
            hra: 20000,
            net_pay: 70000,
            deduction_pf: 4800,
            deduction_esi: 0,
            deduction_pt: 200,
            deduction_tds: 5000,
            deduction_other: 0,
          },
          ...Array(6).fill({
            gross_pay: 30000,
            basic_wage: 15000,
            hra: 7500,
            net_pay: 27000,
            deduction_pf: 1800,
            deduction_esi: 0,
            deduction_pt: 200,
            deduction_tds: 1000,
            deduction_other: 0,
          }),
        ], // 9 employees total, gross = 120,000 + 80,000 + 180,000 = 380,000
      });

      const variance = calculatePayrollVariance(current, prior);

      expect(variance.currentPeriod).toBe("2026-04");
      expect(variance.priorPeriod).toBe("2026-03");
      expect(variance.grossPayVariance).toBe(260000);
      expect(variance.grossPayPercentageChange).toBeGreaterThan(100);
      expect(variance.headcountVariance).toBe(7);

      // Anomalies expected: Gross shift > 15% and Headcount shift > 5
      expect(variance.anomalies.length).toBeGreaterThanOrEqual(2);
      expect(
        variance.anomalies.some((a) =>
          a.includes("Gross remuneration shifted"),
        ),
      ).toBe(true);
      expect(
        variance.anomalies.some((a) =>
          a.includes("Headcount changed significantly"),
        ),
      ).toBe(true);
    });
  });

  describe("generateEpfEcrFile", () => {
    it("produces standard EPFO #~# delimited return text", () => {
      const records: EpfEcrRecord[] = [
        {
          uan: "100987654321",
          memberName: "Priya Sharma",
          grossWages: 50000,
          epfWages: 15000,
          epsWages: 15000,
          edliWages: 15000,
          eeShare: 1800, // 12% of 15k
          erShare: 550, // 3.67% of 15k
          epsShare: 1250, // 8.33% of 15k
          ncpDays: 2,
          refundOfAdvances: 0,
        },
      ];

      const ecrOutput = generateEpfEcrFile(records);
      const fields = ecrOutput.split("#~#");

      expect(fields.length).toBe(11);
      expect(fields[0]).toBe("100987654321");
      expect(fields[1]).toBe("PRIYA SHARMA");
      expect(fields[2]).toBe("50000"); // Gross
      expect(fields[3]).toBe("15000"); // EPF
      expect(fields[4]).toBe("15000"); // EPS
      expect(fields[5]).toBe("15000"); // EDLI
      expect(fields[6]).toBe("1800"); // EE Share
      expect(fields[7]).toBe("1250"); // EPS Share
      expect(fields[8]).toBe("550"); // ER Share
      expect(fields[9]).toBe("2"); // NCP Days
      expect(fields[10]).toBe("0"); // Refund
    });

    it("strips special delimiter characters from member name", () => {
      const records: EpfEcrRecord[] = [
        {
          uan: "100987654322",
          memberName: "John#~Doe",
          grossWages: 25000,
          epfWages: 15000,
          epsWages: 15000,
          edliWages: 15000,
          eeShare: 1800,
          erShare: 550,
          epsShare: 1250,
          ncpDays: 0,
          refundOfAdvances: 0,
        },
      ];

      const ecrOutput = generateEpfEcrFile(records);
      expect(ecrOutput).toContain("JOHNDOE");
      expect(ecrOutput.split("#~#").length).toBe(11);
    });
  });

  describe("generateEsicReturnCsv", () => {
    it("generates 17-digit IP number CSV with contribution breakdown and formula protection", () => {
      const records: EsicReturnRecord[] = [
        {
          ipNumber: "=12345678901234567", // Formula injection attempt
          ipName: "Rahul Verma",
          paidDays: 26,
          totalMonthlyWages: 18000,
          employeeContribution: 135, // 0.75%
          employerContribution: 585, // 3.25%
        },
      ];

      const csv = generateEsicReturnCsv(records);
      const lines = csv.split("\r\n");

      expect(lines.length).toBe(2);
      expect(lines[0]).toContain("IP Number (17-digit)");
      expect(lines[1]).toContain("'=12345678901234567"); // Escaped
      expect(lines[1]).toContain("Rahul Verma");
      expect(lines[1]).toContain("18000.00");
      expect(lines[1]).toContain("135.00");
      expect(lines[1]).toContain("585.00");
    });
  });

  describe("generatePtReturnCsv", () => {
    it("generates State PT summary with slab breakdown and total row", () => {
      const records: PtReturnRecord[] = [
        {
          slabRange: "INR 15,000 - 20,000",
          employeeCount: 15,
          ptRate: 150,
          totalPt: 2250,
        },
        {
          slabRange: "INR 20,001 and above",
          employeeCount: 25,
          ptRate: 200,
          totalPt: 5000,
        },
      ];

      const csv = generatePtReturnCsv("April 2026", records);
      const lines = csv.split("\r\n");

      expect(lines[0]).toContain("Gross Wage Slab Range");
      expect(lines[1]).toContain("April 2026");
      expect(lines[1]).toContain("INR 15,000 - 20,000");
      expect(lines[2]).toContain("INR 20,001 and above");

      // Verify total summary row
      const totalLine = lines[lines.length - 1];
      expect(totalLine).toContain("TOTAL");
      expect(totalLine).toContain("40"); // 15 + 25
      expect(totalLine).toContain("7250.00"); // 2250 + 5000
    });
  });

  describe("generateForm24QCsv", () => {
    it("generates quarterly Annexure-II itemization with PAN and deductions", () => {
      const records: Form24QRecord[] = [
        {
          pan: "ABCDE1234F",
          employeeName: "Aditi Rao",
          grossSalary: 1200000,
          section16Deductions: 77400, // 75k std + 2400 PT
          chapterViaDeductions: 150000, // 80C
          taxableIncome: 972600,
          tdsDeducted: 54350,
        },
      ];

      const csv = generateForm24QCsv("2026-2027", "Q1", records);
      const lines = csv.split("\r\n");

      expect(lines[0]).toContain(
        "Form 24Q Annexure-II Report - FY 2026-2027 - Quarter Q1",
      );
      expect(lines[1]).toContain("PAN of Employee");
      expect(lines[2]).toContain("ABCDE1234F");
      expect(lines[2]).toContain("Aditi Rao");
      expect(lines[2]).toContain("1200000.00");
      expect(lines[2]).toContain("77400.00");
      expect(lines[2]).toContain("150000.00");
      expect(lines[2]).toContain("972600.00");
      expect(lines[2]).toContain("54350.00");
    });
  });
});
