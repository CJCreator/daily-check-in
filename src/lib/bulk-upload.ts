/**
 * Reusable bulk-upload primitives: template generation, workbook parsing and the
 * shared row/result shapes. Any future bulk flow (teams, salary updates) declares
 * a BulkSpec and reuses BulkUploadFlow + these helpers.
 */

export type BulkColumn = {
  key: string;
  label: string;
  required?: boolean;
  example: string;
  hint?: string;
};

export type BulkSpec = {
  key: string;
  title: string;
  fileName: string;
  sheetName: string;
  columns: BulkColumn[];
};

export type BulkRowResult = {
  row_number: number;
  data: Record<string, string>;
  status: "valid" | "invalid";
  /** field key → message, so the grid can highlight the exact cell */
  errors: Record<string, string>;
  committed_employee_id?: string | null;
};

export type ValidationResult = { batchId: string; rows: BulkRowResult[] };

/** Caps shared by the browser pre-check and the server reader (REM-017, FE-54). */
export const BULK_UPLOAD_MAX_BYTES = 5 * 1024 * 1024;
export const BULK_UPLOAD_MAX_ROWS = 1000;

/** Rejects oversized files before any spreadsheet parser touches them. */
export function assertUploadSize(file: { size: number; name?: string }) {
  if (file.size > BULK_UPLOAD_MAX_BYTES) {
    const mb = Math.round(BULK_UPLOAD_MAX_BYTES / (1024 * 1024));
    throw new Error(
      `That file is too large (limit ${mb} MB). Remove unused rows or split it into smaller files.`,
    );
  }
}

function normalise(label: string) {
  return label.toLowerCase().replace(/[^a-z0-9]/g, "");
}

const XLSX_MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Saves an exceljs workbook through a temporary object URL (browser only). */
export async function downloadWorkbook(
  book: import("exceljs").Workbook,
  fileName: string,
) {
  const bytes = new Uint8Array(await book.xlsx.writeBuffer());
  const url = URL.createObjectURL(new Blob([bytes], { type: XLSX_MIME }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

/** Builds and downloads the .xlsx template for a spec, with one example row. */
export async function downloadTemplate(spec: BulkSpec, notes: string[] = []) {
  const { default: ExcelJS } = await import("exceljs");
  const header = spec.columns.map((c) =>
    c.required ? `${c.label} *` : c.label,
  );
  const example = spec.columns.map((c) => c.example);
  const hints = spec.columns.map((c) => c.hint ?? "");

  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet(spec.sheetName);
  sheet.addRows([header, example, hints]);
  spec.columns.forEach((c, i) => {
    sheet.getColumn(i + 1).width = Math.max(16, c.label.length + 4);
  });

  if (notes.length) {
    book.addWorksheet("Notes").addRows([["Notes"], ...notes.map((n) => [n])]);
  }

  await downloadWorkbook(book, spec.fileName);
}

/** Same columns as the .xlsx template, as a plain CSV file. */
export function downloadCsvTemplate(spec: BulkSpec) {
  const header = spec.columns.map((c) =>
    c.required ? `${c.label} *` : c.label,
  );
  const example = spec.columns.map((c) => c.example);
  const csv = [header, example]
    .map((row) =>
      row
        .map((cell) =>
          /[",\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell,
        )
        .join(","),
    )
    .join("\n");

  const url = URL.createObjectURL(
    new Blob([csv], { type: "text/csv;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = spec.fileName.replace(/\.xlsx?$/i, "") + ".csv";
  link.click();
  URL.revokeObjectURL(url);
}

/**
 * Encodes a picked file as base64 for the server reader, which validates the
 * size again before parsing. Chunked so a 5 MB file does not overflow the stack.
 */
export async function fileToBase64(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * Maps a header-first grid (first row = column headings) onto the spec's keys.
 * Pure and parser-agnostic so the browser and server readers share one rule set.
 */
export function gridToRows(
  grid: unknown[][],
  spec: BulkSpec,
): Record<string, string>[] {
  if (!grid.length) throw new Error("That file is empty.");

  const header = (grid[0] ?? []).map((cell) => normalise(String(cell ?? "")));
  const indexByKey = new Map<string, number>();
  for (const column of spec.columns) {
    const idx = header.indexOf(normalise(column.label));
    if (idx >= 0) indexByKey.set(column.key, idx);
  }
  if (indexByKey.size === 0) {
    throw new Error(
      "The column headings don't match the template. Download a fresh template.",
    );
  }

  const rows: Record<string, string>[] = [];
  for (const raw of grid.slice(1)) {
    const row: Record<string, string> = {};
    for (const column of spec.columns) {
      const idx = indexByKey.get(column.key);
      const value = idx === undefined ? "" : raw[idx];
      row[column.key] =
        value === undefined || value === null ? "" : String(value).trim();
    }
    const isBlank = Object.values(row).every((v) => v === "");
    const hinted = spec.columns.filter((c) => c.hint);
    const isHintRow =
      hinted.length > 0 && hinted.every((c) => row[c.key] === c.hint);
    if (isBlank || isHintRow) continue;
    rows.push(row);
  }

  if (!rows.length) throw new Error("No data rows found in that file.");
  return rows;
}

/** Strips the example row a user forgot to delete. */
export function dropExampleRow(spec: BulkSpec, rows: Record<string, string>[]) {
  return rows.filter(
    (row) => !spec.columns.every((c) => row[c.key] === c.example),
  );
}
