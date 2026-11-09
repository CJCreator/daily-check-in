/**
 * Server-side reader for HR bulk uploads (REM-017, DEP-01, FE-54). Replaces the
 * browser-side SheetJS parse of untrusted files. The request's base64 length and
 * the decoded byte cap are both checked before any parser runs; the row cap is
 * applied to the rows the caller would receive, and sheet scans are refused when
 * a sheet is far larger than any template.
 *
 * Accepted formats: .xlsx (zip container) and CSV. Legacy .xls is refused with a
 * save-as message because exceljs does not read it.
 *
 * Residual risk: exceljs inflates the whole workbook into memory before any row
 * or column cap can be counted. The byte cap bounds the compressed input only, so
 * a high-ratio archive can still expand far beyond 5 MB during load. See the
 * REM-017 report for the streaming reader decision.
 */
import { Readable } from "node:stream";

import ExcelJS from "exceljs";

import { EMPLOYEE_BULK_SPEC } from "@/lib/bulk-employees";
import { SALARY_BULK_SPEC } from "@/lib/bulk-salaries";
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

/** A sheet wider than this is refused before its cells are read. Templates use ~10 columns. */
const MAX_SCAN_COLUMNS = 200;
/** Sheet rows scanned = this multiple of the row cap, to allow for formatting-only blank rows. */
const SCAN_ROWS_PER_ROW_CAP = 10;

const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04];
const OLE_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const UTF8_BOM = [0xef, 0xbb, 0xbf];
const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;

/** The upload types a client may name. The server owns the column definitions. */
const SPECS = new Map<string, BulkSpec>(
  [EMPLOYEE_BULK_SPEC, SALARY_BULK_SPEC].map((s): [string, BulkSpec] => [
    s.key,
    s,
  ]),
);

export function specForKey(key: string): BulkSpec {
  const spec = SPECS.get(key);
  if (!spec) {
    throw new BulkUploadError(
      "Unknown upload type. Reload the page and try again.",
    );
  }
  return spec;
}

function maxBase64Chars(limits: BulkUploadLimits): number {
  return Math.ceil(limits.maxBytes / 3) * 4;
}

function tooLargeError(limits: BulkUploadLimits): BulkUploadError {
  const mb = Math.round(limits.maxBytes / (1024 * 1024));
  return new BulkUploadError(
    `That file is too large (limit ${mb} MB). Remove unused rows or split it into smaller files.`,
  );
}

function rowCapError(limits: BulkUploadLimits): BulkUploadError {
  return new BulkUploadError(
    `Please upload at most ${limits.maxRows} rows at a time. Split the file into smaller ones.`,
  );
}

export type UploadRequest = { contentBase64: string; specKey: string };

/**
 * Validates the shape of an upload request. The base64 length is checked here,
 * before any decode, so an oversized request never becomes a large buffer.
 */
export function readUploadRequest(
  input: unknown,
  limits: BulkUploadLimits = DEFAULT_LIMITS,
): UploadRequest {
  const body = (input ?? {}) as { contentBase64?: unknown; specKey?: unknown };
  const contentBase64 =
    typeof body.contentBase64 === "string" ? body.contentBase64 : "";
  if (!contentBase64) throw new BulkUploadError("That file is empty.");
  if (contentBase64.length > maxBase64Chars(limits)) {
    throw tooLargeError(limits);
  }
  const specKey = typeof body.specKey === "string" ? body.specKey : "";
  return { contentBase64, specKey };
}

/** Decodes a base64 upload and enforces the decoded byte cap. */
export function decodeUploadPayload(
  contentBase64: string,
  limits: BulkUploadLimits = DEFAULT_LIMITS,
): Uint8Array {
  if (contentBase64.length > maxBase64Chars(limits)) {
    throw tooLargeError(limits);
  }
  if (contentBase64.length % 4 !== 0 || !BASE64_PATTERN.test(contentBase64)) {
    throw new BulkUploadError("That upload could not be read. Try again.");
  }
  const bytes = new Uint8Array(Buffer.from(contentBase64, "base64"));
  if (bytes.byteLength > limits.maxBytes) throw tooLargeError(limits);
  return bytes;
}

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

function startsWith(bytes: Uint8Array, magic: number[]): boolean {
  return magic.every((byte, i) => bytes[i] === byte);
}

/** Reads the first non-Notes sheet of an upload into a grid of cell text. */
async function readGrid(
  bytes: Uint8Array,
  limits: BulkUploadLimits,
): Promise<string[][]> {
  if (bytes.byteLength === 0) throw new BulkUploadError("That file is empty.");
  if (bytes.byteLength > limits.maxBytes) throw tooLargeError(limits);

  const data = startsWith(bytes, UTF8_BOM) ? bytes.subarray(3) : bytes;
  if (startsWith(data, OLE_MAGIC)) {
    throw new BulkUploadError(
      "Old Excel .xls files are not supported. Open the file in Excel and save it as .xlsx or .csv.",
    );
  }

  const book = new ExcelJS.Workbook();
  try {
    if (startsWith(data, ZIP_MAGIC)) {
      // exceljs types its loader against a different Buffer declaration; the runtime value is the same.
      const xlsx = Buffer.from(data) as unknown as Parameters<
        ExcelJS.Xlsx["load"]
      >[0];
      await book.xlsx.load(xlsx);
    } else {
      // Identity map keeps every cell as the text in the file: no numeric or date coercion.
      await book.csv.read(Readable.from([Buffer.from(data)]), {
        map: (value: unknown) => value,
      });
    }
  } catch {
    throw new BulkUploadError(
      "We could not read that file. Save it as .xlsx or .csv and try again.",
    );
  }

  const sheet =
    book.worksheets.find((ws) => ws.name !== "Notes") ?? book.worksheets[0];
  if (!sheet) throw new BulkUploadError("That file has no sheets.");
  if (sheet.columnCount > MAX_SCAN_COLUMNS) {
    throw new BulkUploadError(
      `That sheet has too many columns (limit ${MAX_SCAN_COLUMNS}). Use the template and remove extra columns.`,
    );
  }
  if (sheet.rowCount > limits.maxRows * SCAN_ROWS_PER_ROW_CAP) {
    throw rowCapError(limits);
  }

  const grid: string[][] = [];
  for (let r = 1; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    const cells: string[] = [];
    for (let c = 1; c <= sheet.columnCount; c++) {
      cells.push(cellText(row.getCell(c).value));
    }
    grid.push(cells);
  }
  return grid;
}

/**
 * Parses an upload against a registered spec (employees, salaries). Throws
 * BulkUploadError with a user-facing message.
 */
export async function parseBulkWorkbook(
  bytes: Uint8Array,
  spec: BulkSpec,
  limits: BulkUploadLimits = DEFAULT_LIMITS,
): Promise<Record<string, string>[]> {
  const grid = await readGrid(bytes, limits);

  let rows: Record<string, string>[];
  try {
    rows = gridToRows(grid, spec);
  } catch (err) {
    throw new BulkUploadError(
      err instanceof Error ? err.message : "That file could not be read.",
    );
  }

  if (rows.length > limits.maxRows) throw rowCapError(limits);
  return rows;
}

/**
 * Parses an upload keyed by its own first-row headings, for imports whose
 * columns are matched by the caller (holidays accept several heading spellings).
 * Blank rows are dropped; the row cap applies to the rows returned.
 */
export async function parseHeaderedWorkbook(
  bytes: Uint8Array,
  limits: BulkUploadLimits = DEFAULT_LIMITS,
): Promise<Record<string, string>[]> {
  const grid = await readGrid(bytes, limits);
  const [headerRow = [], ...body] = grid;
  const headers = headerRow.map((h) => h.trim());

  const rows: Record<string, string>[] = [];
  for (const raw of body) {
    const row: Record<string, string> = {};
    headers.forEach((heading, i) => {
      if (!heading || heading === "__proto__") return;
      if (Object.prototype.hasOwnProperty.call(row, heading)) return;
      row[heading] = (raw[i] ?? "").trim();
    });
    if (Object.values(row).every((v) => v === "")) continue;
    rows.push(row);
  }

  if (rows.length > limits.maxRows) throw rowCapError(limits);
  return rows;
}
