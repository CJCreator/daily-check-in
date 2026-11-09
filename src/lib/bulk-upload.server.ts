/**
 * Server-side reader for HR bulk uploads (REM-017, DEP-01, FE-54). Replaces the
 * browser-side SheetJS parse of untrusted files. The byte cap is checked before
 * any parser runs; the row cap is applied to the rows the caller would receive.
 *
 * Limitation: exceljs loads the workbook into memory before the row cap can be
 * counted, so the byte cap is the only bound on work done before the check.
 */
import ExcelJS from "exceljs";

import {
  BULK_UPLOAD_MAX_BYTES,
  BULK_UPLOAD_MAX_ROWS,
  gridToRows,
  type BulkSpec,
} from "@/lib/bulk-upload";

export { BULK_UPLOAD_MAX_BYTES, BULK_UPLOAD_MAX_ROWS };

export type BulkUploadLimits = { maxBytes: number; maxRows: number };

export class BulkUploadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BulkUploadError";
  }
}

const DEFAULT_LIMITS: BulkUploadLimits = {
  maxBytes: BULK_UPLOAD_MAX_BYTES,
  maxRows: BULK_UPLOAD_MAX_ROWS,
};

function isoDateUtc(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(
    d.getUTCDate(),
  ).padStart(2, "0")}`;
}

/** Flattens an exceljs cell value to the text the row mapper expects. */
function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return isoDateUtc(value);
  if (typeof value === "object") {
    if ("formula" in value || "sharedFormula" in value) {
      const result = (value as ExcelJS.CellFormulaValue).result;
      return result === undefined ? "" : cellText(result as ExcelJS.CellValue);
    }
    if ("richText" in value) {
      return (value as ExcelJS.CellRichTextValue).richText
        .map((part) => part.text)
        .join("");
    }
    if ("text" in value) return String((value as { text: unknown }).text ?? "");
    if ("error" in value) return "";
    return "";
  }
  return String(value);
}

/**
 * Parses the first non-Notes sheet of an uploaded .xlsx/.csv-as-workbook into
 * spec-keyed rows. Throws BulkUploadError with a user-facing message.
 */
export async function parseBulkWorkbook(
  bytes: Uint8Array,
  spec: BulkSpec,
  limits: BulkUploadLimits = DEFAULT_LIMITS,
): Promise<Record<string, string>[]> {
  if (bytes.byteLength === 0) throw new BulkUploadError("That file is empty.");
  if (bytes.byteLength > limits.maxBytes) {
    const mb = Math.round(limits.maxBytes / (1024 * 1024));
    throw new BulkUploadError(
      `That file is too large (limit ${mb} MB). Remove unused rows or split it into smaller files.`,
    );
  }

  // exceljs types its loader against a different Buffer declaration; the runtime value is the same.
  const data = Buffer.from(bytes) as unknown as Parameters<
    ExcelJS.Xlsx["load"]
  >[0];
  const book = new ExcelJS.Workbook();
  try {
    await book.xlsx.load(data);
  } catch {
    throw new BulkUploadError(
      "We could not read that file. Save it as .xlsx or .csv and try again.",
    );
  }

  const sheet =
    book.worksheets.find((ws) => ws.name !== "Notes") ?? book.worksheets[0];
  if (!sheet) throw new BulkUploadError("That file has no sheets.");

  const grid: string[][] = [];
  for (let r = 1; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    const cells: string[] = [];
    for (let c = 1; c <= sheet.columnCount; c++) {
      cells.push(cellText(row.getCell(c).value));
    }
    grid.push(cells);
  }

  let rows: Record<string, string>[];
  try {
    rows = gridToRows(grid, spec);
  } catch (err) {
    throw new BulkUploadError(
      err instanceof Error ? err.message : "That file could not be read.",
    );
  }

  if (rows.length > limits.maxRows) {
    throw new BulkUploadError(
      `Please upload at most ${limits.maxRows} rows at a time. Split the file into smaller ones.`,
    );
  }
  return rows;
}
