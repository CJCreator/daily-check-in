/**
 * Direct Deposit & Pay Distribution Engine.
 * Supports standard NEFT / RTGS banking formats, checksum validation, and four-eyes authorization.
 */

export type PaymentMethod = "neft" | "rtgs" | "nach" | "manual";

export type PayoutBatchStatus =
  | "draft"
  | "pending_approval"
  | "approved"
  | "disbursed"
  | "rejected"
  | "cancelled";

export type PayoutBatchItem = {
  employeeId: string;
  employeeName: string;
  accountHolderName: string;
  accountNumber: string;
  ifscCode: string;
  bankName: string;
  amount: number;
  narration: string;
  payslipId: string;
};

export type PayoutValidationError = {
  employeeId: string;
  employeeName: string;
  field: string;
  message: string;
};

export type PayoutValidationResult = {
  valid: boolean;
  errors: PayoutValidationError[];
  totalAmount: number;
  totalEmployees: number;
};

export const IFSC_REGEX = /^[A-Z]{4}0[A-Z0-9]{6}$/;

/**
 * Validates payout transaction items against banking constraints.
 */
export function validatePayoutBatch(
  items: PayoutBatchItem[],
): PayoutValidationResult {
  const errors: PayoutValidationError[] = [];
  let totalAmount = 0;

  for (const item of items) {
    if (!item.amount || item.amount <= 0) {
      errors.push({
        employeeId: item.employeeId,
        employeeName: item.employeeName,
        field: "amount",
        message: `Disbursement amount must be greater than zero. Received: ${item.amount}`,
      });
    } else {
      totalAmount += item.amount;
    }

    if (!item.accountNumber || item.accountNumber.trim().length < 6) {
      errors.push({
        employeeId: item.employeeId,
        employeeName: item.employeeName,
        field: "accountNumber",
        message: `Invalid bank account number: "${item.accountNumber || ""}"`,
      });
    }

    if (
      !item.ifscCode ||
      !IFSC_REGEX.test(item.ifscCode.toUpperCase().trim())
    ) {
      errors.push({
        employeeId: item.employeeId,
        employeeName: item.employeeName,
        field: "ifscCode",
        message: `Invalid Indian IFSC code format: "${item.ifscCode || ""}". Must match 4 alpha, 0, 6 alphanumeric.`,
      });
    }

    if (!item.accountHolderName || item.accountHolderName.trim().length === 0) {
      errors.push({
        employeeId: item.employeeId,
        employeeName: item.employeeName,
        field: "accountHolderName",
        message: "Beneficiary account holder name is required.",
      });
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    totalAmount: Math.round(totalAmount * 100) / 100,
    totalEmployees: items.length,
  };
}

/**
 * Computes deterministic hash / checksum across all items in a payout batch.
 */
export function generatePayoutChecksum(items: PayoutBatchItem[]): string {
  // Sort items deterministically by employeeId
  const sorted = [...items].sort((a, b) =>
    a.employeeId.localeCompare(b.employeeId),
  );

  const payloadString = sorted
    .map(
      (i) =>
        `${i.employeeId}:${i.accountNumber}:${i.ifscCode.toUpperCase()}:${i.amount.toFixed(2)}`,
    )
    .join("|");

  // Lightweight deterministic 32-bit FNV-1a & polynomial hash
  let h1 = 0xdeadbeef;
  let h2 = 0x41c64e6d;
  for (let i = 0; i < payloadString.length; i++) {
    const ch = payloadString.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 =
    Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^
    Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 =
    Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^
    Math.imul(h1 ^ (h1 >>> 13), 3266489909);

  return (
    (h2 >>> 0).toString(16).padStart(8, "0") +
    (h1 >>> 0).toString(16).padStart(8, "0")
  );
}

/**
 * Sanitizes CSV cell content against CSV injection formulas (=, +, -, @).
 */
export function sanitizeCsvField(value: string | number): string {
  let str = String(value ?? "").trim();
  // Formula injection prevention
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (str.includes(",") || str.includes('"') || str.includes("\n")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Generates standard NEFT / RTGS CSV file content for bank clearing.
 */
export function generateNeftRtgsCsv(params: {
  batchReference: string;
  senderAccountNumber?: string;
  senderName?: string;
  items: PayoutBatchItem[];
}): string {
  const {
    batchReference,
    senderAccountNumber = "CORP0000000000",
    senderName = "COMPANY PAYROLL",
    items,
  } = params;

  const headers = [
    "Payment Mode",
    "Beneficiary Account Number",
    "Amount (INR)",
    "Beneficiary Name",
    "IFSC Code",
    "Sender Account Number",
    "Sender Name",
    "Batch Reference",
    "Payment Narration",
  ];

  const rows = items.map((item) => {
    // Mode is RTGS for amounts >= ₹2,00,000, otherwise NEFT
    const paymentMode = item.amount >= 200000 ? "RTGS" : "NEFT";
    return [
      paymentMode,
      sanitizeCsvField(item.accountNumber),
      item.amount.toFixed(2),
      sanitizeCsvField(item.accountHolderName),
      sanitizeCsvField(item.ifscCode.toUpperCase()),
      sanitizeCsvField(senderAccountNumber),
      sanitizeCsvField(senderName),
      sanitizeCsvField(batchReference),
      sanitizeCsvField(item.narration),
    ].join(",");
  });

  return [headers.join(","), ...rows].join("\r\n");
}

/**
 * Verifies Four-Eyes dual control authorization for payout release.
 * Ensures the initiating officer cannot approve their own batch.
 */
export function verifyFourEyesApproval(params: {
  initiatedBy: string;
  approverId: string;
}): { authorized: boolean; reason?: string } {
  if (!params.approverId) {
    return { authorized: false, reason: "Approver ID is required." };
  }
  if (params.initiatedBy === params.approverId) {
    return {
      authorized: false,
      reason:
        "Dual Control Violation: The initiating user cannot approve the payout batch. A separate authorizing officer is required.",
    };
  }
  return { authorized: true };
}
