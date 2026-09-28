import { describe, expect, it } from "bun:test";
import {
  generateNeftRtgsCsv,
  generatePayoutChecksum,
  validatePayoutBatch,
  verifyFourEyesApproval,
  type PayoutBatchItem,
} from "@/lib/payout";

describe("Pay Distribution & Direct Deposit Engine", () => {
  const validItems: PayoutBatchItem[] = [
    {
      employeeId: "emp-1",
      employeeName: "Alice Sharma",
      accountHolderName: "Alice Sharma",
      accountNumber: "123456789012",
      ifscCode: "HDFC0001234",
      bankName: "HDFC Bank",
      amount: 85000,
      narration: "Salary for 2026-04",
      payslipId: "ps-1",
    },
    {
      employeeId: "emp-2",
      employeeName: "Bob Verma",
      accountHolderName: "Bob Verma",
      accountNumber: "987654321098",
      ifscCode: "ICIC0005678",
      bankName: "ICICI Bank",
      amount: 250000, // >= 2L -> RTGS
      narration: "Salary for 2026-04",
      payslipId: "ps-2",
    },
  ];

  describe("validatePayoutBatch", () => {
    it("accepts valid Indian banking items and sums total amount", () => {
      const res = validatePayoutBatch(validItems);
      expect(res.valid).toBe(true);
      expect(res.errors.length).toBe(0);
      expect(res.totalAmount).toBe(335000);
      expect(res.totalEmployees).toBe(2);
    });

    it("flags invalid IFSC codes, short account numbers, and zero amounts", () => {
      const invalidItems: PayoutBatchItem[] = [
        {
          employeeId: "emp-3",
          employeeName: "Charlie",
          accountHolderName: "",
          accountNumber: "123", // too short
          ifscCode: "INVALID_IFSC",
          bankName: "SBI",
          amount: 0, // invalid amount
          narration: "Salary",
          payslipId: "ps-3",
        },
      ];

      const res = validatePayoutBatch(invalidItems);
      expect(res.valid).toBe(false);
      expect(res.errors.length).toBe(4); // amount, account, ifsc, accountHolderName
    });
  });

  describe("generatePayoutChecksum", () => {
    it("produces deterministic checksum regardless of item order", () => {
      const checksum1 = generatePayoutChecksum(validItems);
      const checksum2 = generatePayoutChecksum([...validItems].reverse());
      expect(checksum1).toBe(checksum2);
      expect(checksum1.length).toBeGreaterThan(0);
    });
  });

  describe("generateNeftRtgsCsv", () => {
    it("generates RFC 4180 CSV with NEFT for < 2L and RTGS for >= 2L", () => {
      const csv = generateNeftRtgsCsv({
        batchReference: "BATCH-202604-001",
        senderAccountNumber: "CORP12345678",
        senderName: "Acme Corp Ltd",
        items: validItems,
      });

      const lines = csv.split("\r\n");
      expect(lines.length).toBe(3); // header + 2 rows

      // Alice (< 2L) -> NEFT
      expect(lines[1]).toContain(
        "NEFT,123456789012,85000.00,Alice Sharma,HDFC0001234",
      );
      // Bob (>= 2L) -> RTGS
      expect(lines[2]).toContain(
        "RTGS,987654321098,250000.00,Bob Verma,ICIC0005678",
      );
    });
  });

  describe("verifyFourEyesApproval", () => {
    it("allows approval by a distinct authorizing officer", () => {
      const res = verifyFourEyesApproval({
        initiatedBy: "hr-admin-uuid",
        approverId: "cfo-finance-uuid",
      });
      expect(res.authorized).toBe(true);
    });

    it("rejects approval by the same user who initiated the payout (dual control)", () => {
      const res = verifyFourEyesApproval({
        initiatedBy: "hr-admin-uuid",
        approverId: "hr-admin-uuid",
      });
      expect(res.authorized).toBe(false);
      expect(res.reason).toContain("Dual Control Violation");
    });
  });
});
