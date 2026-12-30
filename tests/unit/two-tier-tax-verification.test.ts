import { describe, expect, it } from "bun:test";
import { calculateProjectedMonthlyTds, type TaxDeclarations } from "@/lib/tax";
import {
  handleUploadTaxProof,
  handleVerifyTaxDeclaration,
} from "@/lib/tax.functions";
import { NOTHING_APPROVED } from "../fixtures/tax-amounts";

describe("Ticket 11: Two-Tier Tax Investment Verification (Provisional vs Audited Proofs)", () => {
  describe("calculateProjectedMonthlyTds Cutoff Switching & Deduction Rules", () => {
    const declaredDeductions: Partial<TaxDeclarations> = {
      regime: "old",
      section_80c: 150000,
      section_80d: 25000,
      section_80ccd_1b: 50000,
      section_24b: 200000,
      annual_rent_paid: 240000,
      // Verified amounts by HR audit
      section_80c_verified: 60000,
      section_80d_verified: 0, // Unverified -> drops to 0 post cutoff
      section_80ccd_1b_verified: 50000,
      section_24b_verified: 150000,
      annual_rent_paid_verified: 180000,
    };

    it("projects TDS using declared amounts before company cutoff date", () => {
      // Month 8 (December 2026), Cutoff is Feb 15
      const result = calculateProjectedMonthlyTds({
        ytdGross: 800000,
        ytdTdsDeducted: 40000,
        currentMonthGross: 100000,
        monthsCompleted: 8,
        regime: "old",
        declarations: declaredDeductions,
        currentDate: "2026-12-31",
        cutoffDate: "02-15",
      });

      // Before cutoff, all declared deductions must be counted
      expect(result.annualTaxResult.chapterViADeductions).toBe(
        150000 + 25000 + 50000 + 200000, // 80C + 80D + 80CCD(1B) + 24B = 425,000
      );
      // HRA exemption calculated with declared 240,000 rent
      expect(result.annualTaxResult.hraExemption).toBeGreaterThan(0);
    });

    it("projects TDS using declared amounts when isPostCutoff is explicitly false", () => {
      const result = calculateProjectedMonthlyTds({
        ytdGross: 900000,
        ytdTdsDeducted: 45000,
        currentMonthGross: 100000,
        monthsCompleted: 9,
        regime: "old",
        declarations: declaredDeductions,
        isPostCutoff: false,
      });

      expect(result.annualTaxResult.chapterViADeductions).toBe(425000);
    });

    it("switches strictly to verified amounts post-cutoff, dropping unverified deductions to zero", () => {
      // Month 10 (February 20, 2027), Cutoff is Feb 15
      const result = calculateProjectedMonthlyTds({
        ytdGross: 1000000,
        ytdTdsDeducted: 50000,
        currentMonthGross: 100000,
        monthsCompleted: 10,
        regime: "old",
        declarations: declaredDeductions,
        currentDate: "2027-02-20",
        cutoffDate: "02-15",
      });

      // Post-cutoff Chapter VI-A should strictly reflect verified amounts:
      // 80C verified: 60,000
      // 80D verified: 0 (declared 25,000 dropped to 0)
      // 80CCD(1B) verified: 50,000
      // 24B verified: 150,000
      // Total Chapter VI-A = 60,000 + 0 + 50,000 + 150,000 = 260,000
      expect(result.annualTaxResult.chapterViADeductions).toBe(260000);

      // Verified rent (180,000) used instead of declared rent (240,000)
      // Annual Basic = 100,000 * 0.5 * 12 = 600,000
      // Rent excess = 180,000 - 10%(600,000) = 120,000
      expect(result.annualTaxResult.hraExemption).toBe(120000);
    });

    it("drops completely unverified declaration to zero deductions post-cutoff", () => {
      const unverifiedOnly: Partial<TaxDeclarations> = {
        regime: "old",
        section_80c: 150000,
        section_80d: 50000,
        // No verified fields provided
      };

      const result = calculateProjectedMonthlyTds({
        ytdGross: 1000000,
        ytdTdsDeducted: 50000,
        currentMonthGross: 100000,
        monthsCompleted: 10,
        regime: "old",
        declarations: unverifiedOnly,
        isPostCutoff: true,
      });

      // Every unverified deduction drops to 0
      expect(result.annualTaxResult.chapterViADeductions).toBe(0);
      expect(result.annualTaxResult.hraExemption).toBe(0);
    });
  });

  describe("Q4 Shortfall Recovery Algorithm", () => {
    it("recovers TDS shortfall across remaining Q4 months when verified amount is lower than declared amount", () => {
      const monthlyGross = 100000;
      const declarations: Partial<TaxDeclarations> = {
        regime: "old",
        section_80c: 150000,
        section_80d: 25000,
        // Verified during Jan/Feb audit: only ₹50k for 80C, ₹0 for 80D
        section_80c_verified: 50000,
        section_80d_verified: 0,
      };

      // Months 0 to 9 (April through January): provisional deductions based on full ₹1.75L declared deductions
      const decResult = calculateProjectedMonthlyTds({
        ytdGross: 800000,
        ytdTdsDeducted: 8 * 9317,
        currentMonthGross: monthlyGross,
        monthsCompleted: 8,
        regime: "old",
        declarations,
        currentDate: "2026-12-31",
        cutoffDate: "02-15",
      });

      const provisionalAnnualTax = decResult.annualTaxResult.totalAnnualTax;
      expect(provisionalAnnualTax).toBe(111800);
      const provisionalMonthlyTds = Math.round(provisionalAnnualTax / 12); // ~9,317

      // Suppose by end of January (10 months into FY, monthsCompleted = 9), employee paid 10 * provisionalMonthlyTds
      const ytdTdsPaidByJan = provisionalMonthlyTds * 10; // 93,170

      // In February (Month 11, monthsCompleted = 10, 2 months remaining: Feb and Mar)
      // Cutoff date has passed (Feb 20 > Feb 15)
      const febResult = calculateProjectedMonthlyTds({
        ytdGross: 1000000,
        ytdTdsDeducted: ytdTdsPaidByJan,
        currentMonthGross: monthlyGross,
        monthsCompleted: 10,
        regime: "old",
        declarations,
        currentDate: "2027-02-20",
        cutoffDate: "02-15",
      });

      // Total annual tax increased because ₹1.25L of deductions were unverified
      const postCutoffAnnualTax = febResult.annualTaxResult.totalAnnualTax;
      expect(postCutoffAnnualTax).toBe(148200);
      expect(postCutoffAnnualTax).toBeGreaterThan(provisionalAnnualTax);

      // Remaining tax to recover = 148,200 - 93,170 = 55,030
      // Spread across 2 months (Feb and Mar): 55,030 / 2 = 27,515 per month
      expect(febResult.monthsRemaining).toBe(2);
      expect(febResult.remainingTaxToDeduct).toBe(55030);
      expect(febResult.monthlyTds).toBe(Math.round(55030 / 2));
      expect(febResult.monthlyTds).toBeGreaterThan(provisionalMonthlyTds * 2);

      // In March (Month 12, monthsCompleted = 11, 1 month remaining: final month)
      const ytdTdsPaidByFeb = ytdTdsPaidByJan + febResult.monthlyTds;
      const marResult = calculateProjectedMonthlyTds({
        ytdGross: 1100000,
        ytdTdsDeducted: ytdTdsPaidByFeb,
        currentMonthGross: monthlyGross,
        monthsCompleted: 11,
        regime: "old",
        declarations,
        currentDate: "2027-03-25",
        cutoffDate: "02-15",
      });

      expect(marResult.monthsRemaining).toBe(1);
      // In final month, monthly TDS equals the exact remaining shortfall
      expect(marResult.monthlyTds).toBe(marResult.remainingTaxToDeduct);
      expect(ytdTdsPaidByFeb + marResult.monthlyTds).toBe(postCutoffAnnualTax);
    });
  });

  describe("Server Functions: uploadTaxProof and verifyTaxDeclaration", () => {
    /** A declaration row: the fields the tests read are typed, the rest stay unknown. */
    interface DeclarationRow {
      id?: string;
      employee_id?: string;
      financial_year?: string;
      proof_documents?: {
        fileName: string;
        amount?: number;
        [field: string]: unknown;
      }[];
      [field: string]: unknown;
    }
    type Filters = Record<string, unknown>;
    type UpdateChain = {
      eq: (field: string, val: unknown) => UpdateChain;
      then: (resolve: (value: { error: null }) => unknown) => unknown;
    };
    type DeclarationChain = {
      select: () => DeclarationChain;
      eq: (field: string, val: unknown) => DeclarationChain;
      maybeSingle: () => Promise<{ data: DeclarationRow | null; error: null }>;
      update: (patch: DeclarationRow) => UpdateChain;
      insert: (row: DeclarationRow) => Promise<{ error: null }>;
    };

    function createMockDb(initialDeclarations: DeclarationRow[] = []) {
      const declarations = [...initialDeclarations];
      const auditLogs: DeclarationRow[] = [];

      const db = {
        declarations,
        auditLogs,
        from(table: string) {
          if (table === "employee_tax_declarations") {
            const filters: Filters = {};
            const chain: DeclarationChain = {
              select: () => chain,
              eq: (field: string, val: unknown) => {
                filters[field] = val;
                return chain;
              },
              maybeSingle: async () => {
                const found = declarations.find((d) =>
                  Object.entries(filters).every(([k, v]) => d[k] === v),
                );
                return { data: found ? { ...found } : null, error: null };
              },
              update: (patch: DeclarationRow) => {
                const updateFilters: Filters = {};
                const updateChain: UpdateChain = {
                  eq: (field: string, val: unknown) => {
                    updateFilters[field] = val;
                    return updateChain;
                  },
                  then: (resolve: (value: { error: null }) => unknown) => {
                    const idx = declarations.findIndex((d) =>
                      Object.entries(updateFilters).every(
                        ([k, v]) => d[k] === v,
                      ),
                    );
                    if (idx !== -1) {
                      declarations[idx] = {
                        ...declarations[idx],
                        ...patch,
                      };
                    }
                    return resolve({ error: null });
                  },
                };
                return updateChain;
              },
              insert: async (row: DeclarationRow) => {
                const newRow = {
                  id: row.id ?? `decl-${declarations.length + 1}`,
                  ...row,
                };
                declarations.push(newRow);
                return { error: null };
              },
            };
            return chain;
          }
          if (table === "audit_logs") {
            return {
              insert: async (row: DeclarationRow) => {
                auditLogs.push(row);
                return { error: null };
              },
            };
          }
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: null, error: null }),
              }),
            }),
          };
        },
      };
      return db;
    }

    it("uploadTaxProof appends proof document to existing declaration", async () => {
      const mockDb = createMockDb([
        {
          id: "decl-1",
          employee_id: "emp-101",
          financial_year: "2026-27",
          proof_documents: [
            {
              id: "doc-0",
              section: "section_80c",
              fileName: "lic_receipt.pdf",
              fileUrl: "https://storage.test/lic.pdf",
              amount: 30000,
              uploadedAt: "2026-10-01T10:00:00Z",
            },
          ],
        },
      ]);

      const res = await handleUploadTaxProof(mockDb, "emp-101", {
        financialYear: "2026-27",
        section: "section_80d",
        fileName: "health_insurance.pdf",
        fileUrl: "emp-101/tax-proof-health.pdf",
        amount: 25000,
      });

      expect(res.ok).toBe(true);
      expect(res.document).toBeDefined();
      expect(res.document.section).toBe("section_80d");
      expect(res.document.fileName).toBe("health_insurance.pdf");
      expect(res.document.amount).toBe(25000);

      const updated = mockDb.declarations.find(
        (d) => d.employee_id === "emp-101",
      );
      expect(updated!.proof_documents!.length).toBe(2);
      expect(updated!.proof_documents![1].fileName).toBe(
        "health_insurance.pdf",
      );
    });

    it("uploadTaxProof creates declaration if none exists yet", async () => {
      const mockDb = createMockDb([]);

      const res = await handleUploadTaxProof(mockDb, "emp-202", {
        financialYear: "2026-27",
        section: "section_80c",
        fileName: "elss_statement.pdf",
        fileUrl: "emp-202/tax-proof-elss.pdf",
        amount: 50000,
      });

      expect(res.ok).toBe(true);
      expect(mockDb.declarations.length).toBe(1);
      const created = mockDb.declarations[0];
      expect(created!.employee_id).toBe("emp-202");
      expect(created!.proof_documents!.length).toBe(1);
      expect(created!.proof_documents![0].amount).toBe(50000);
    });

    it("verifyTaxDeclaration updates verified amounts and status", async () => {
      const mockDb = createMockDb([
        {
          id: "decl-3",
          employee_id: "emp-303",
          financial_year: "2026-27",
          section_80c: 150000,
          section_80d: 25000,
          section_80c_verified: 0,
          section_80d_verified: 0,
          verification_status: "pending",
        },
      ]);

      const res = await handleVerifyTaxDeclaration(
        mockDb,
        "hr-admin-1",
        "user-hr-1",
        {
          employeeId: "emp-303",
          financialYear: "2026-27",
          verifiedAmounts: {
            ...NOTHING_APPROVED,
            section_80c: 120000,
            section_80d: 20000,
          },
          verificationStatus: "partially_verified",
          note: "Approved 1.2L of 80C and 20k of 80D receipts",
        },
      );

      expect(res.ok).toBe(true);
      const updated = mockDb.declarations.find(
        (d) => d.employee_id === "emp-303",
      );
      expect(updated!.section_80c_verified).toBe(120000);
      expect(updated!.section_80d_verified).toBe(20000);
      expect(updated!.verification_status).toBe("partially_verified");
      expect(updated!.verified_by).toBe("hr-admin-1");
      expect(updated!.verified_at).toBeDefined();

      // Audit log must be recorded
      expect(mockDb.auditLogs.length).toBe(1);
      expect(mockDb.auditLogs[0].action).toBe("verify_tax_declaration");
      expect(mockDb.auditLogs[0].entity_id).toBe("emp-303");
    });

    it("verifyTaxDeclaration sets verificationStatus to rejected and records audit", async () => {
      const mockDb = createMockDb([
        {
          id: "decl-4",
          employee_id: "emp-404",
          financial_year: "2026-27",
          section_80c: 150000,
          verification_status: "pending",
        },
      ]);

      const res = await handleVerifyTaxDeclaration(
        mockDb,
        "hr-admin-1",
        "user-hr-1",
        {
          employeeId: "emp-404",
          financialYear: "2026-27",
          verifiedAmounts: {},
          verificationStatus: "rejected",
          note: "Fraudulent receipts submitted",
        },
      );

      expect(res.ok).toBe(true);
      const updated = mockDb.declarations.find(
        (d) => d.employee_id === "emp-404",
      );
      expect(updated!.section_80c_verified).toBe(0);
      expect(updated!.verification_status).toBe("rejected");
      expect(mockDb.auditLogs.length).toBe(1);
    });
  });
});
