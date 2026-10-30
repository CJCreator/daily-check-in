/**
 * Reads the current process's CSV for pilot reconciliation. Pure: text in, rows and problems out.
 */

/** Splits CSV text into records. Handles a BOM, CRLF or LF, quoted commas, quoted newlines and "" escapes. */
export function parseCsvText(input: string): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const records: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      records.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    records.push(row);
  }
  return records;
}

export type ProcessFileRow = {
  /** 1-based record number in the file; the header is record 1. */
  line: number;
  employeeCode: string;
  email: string;
  payableDays: number;
  lopDays: number | null;
  netPay: number | null;
  notes: string;
};

export type ProcessFileParse = {
  rows: ProcessFileRow[];
  /** Problems that stop a row (or the whole file) from being used. */
  errors: string[];
};

const HEADER_ALIASES: Record<string, string[]> = {
  employee_code: [
    "employeecode",
    "employeeid",
    "empcode",
    "empid",
    "code",
    "employeeno",
  ],
  email: ["email", "emailid", "emailaddress", "workemail"],
  payable_days: ["payabledays", "paiddays", "dayspayable", "payable"],
  lop_days: ["lopdays", "lop", "lossofpaydays", "lwpdays", "unpaiddays"],
  net_pay: ["netpay", "netsalary", "net", "netpayable", "takehome"],
  notes: ["notes", "note", "remarks", "comment", "comments"],
};

function normaliseHeader(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function parseNumber(raw: string): number | null | "invalid" {
  const cleaned = raw
    .trim()
    .replace(/^(rs\.?|inr|₹)\s*/i, "")
    .replace(/,/g, "");
  if (cleaned === "") return null;
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return "invalid";
  return Number(cleaned);
}

/** Reads the current process's CSV. Never throws; problems are returned in `errors`. */
export function parseProcessFile(text: string): ProcessFileParse {
  const records = parseCsvText(text);
  const errors: string[] = [];
  const headerRecord = records[0];
  if (!headerRecord || headerRecord.every((c) => c.trim() === "")) {
    return { rows: [], errors: ["The file is empty."] };
  }
  const index: Record<string, number> = {};
  headerRecord.forEach((cell, i) => {
    const n = normaliseHeader(cell);
    for (const [key, aliases] of Object.entries(HEADER_ALIASES)) {
      if (index[key] === undefined && aliases.includes(n)) index[key] = i;
    }
  });
  if (index["employee_code"] === undefined && index["email"] === undefined) {
    errors.push("The file needs an employee_code column or an email column.");
  }
  if (index["payable_days"] === undefined) {
    errors.push("The file needs a payable_days column.");
  }
  if (errors.length > 0) return { rows: [], errors };

  const cell = (rec: string[], key: string) =>
    index[key] === undefined ? "" : (rec[index[key]!] ?? "").trim();

  const rows: ProcessFileRow[] = [];
  for (let r = 1; r < records.length; r++) {
    const rec = records[r]!;
    if (rec.every((c) => c.trim() === "")) continue;
    const line = r + 1;
    const employeeCode = cell(rec, "employee_code");
    const email = cell(rec, "email");
    if (!employeeCode && !email) {
      errors.push(`Row ${line}: no employee code or email.`);
      continue;
    }
    const payable = parseNumber(cell(rec, "payable_days"));
    if (payable === null || payable === "invalid") {
      errors.push(`Row ${line}: payable_days is missing or not a number.`);
      continue;
    }
    const lop = parseNumber(cell(rec, "lop_days"));
    const net = parseNumber(cell(rec, "net_pay"));
    if (lop === "invalid" || net === "invalid") {
      errors.push(`Row ${line}: lop_days or net_pay is not a number.`);
      continue;
    }
    rows.push({
      line,
      employeeCode,
      email,
      payableDays: payable,
      lopDays: lop,
      netPay: net,
      notes: cell(rec, "notes"),
    });
  }
  return { rows, errors };
}
