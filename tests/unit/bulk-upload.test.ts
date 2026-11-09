import test from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";

import type { BulkSpec } from "../../src/lib/bulk-upload";
import { gridToRows } from "../../src/lib/bulk-upload";
import {
  BULK_UPLOAD_MAX_BYTES,
  BULK_UPLOAD_MAX_ROWS,
  BulkUploadError,
  parseBulkWorkbook,
} from "../../src/lib/bulk-upload.server";

const SPEC: BulkSpec = {
  key: "test",
  title: "Test",
  fileName: "test-template.xlsx",
  sheetName: "People",
  columns: [
    {
      key: "name",
      label: "Full name",
      required: true,
      example: "Asha Rao",
      hint: "Required",
    },
    {
      key: "email",
      label: "Work email",
      required: true,
      example: "asha@example.com",
      hint: "Required",
    },
    { key: "team", label: "Team", example: "Platform", hint: "Optional" },
  ],
};

async function workbookBytes(
  build: (book: ExcelJS.Workbook) => void,
): Promise<Uint8Array> {
  const book = new ExcelJS.Workbook();
  build(book);
  const out = await book.xlsx.writeBuffer();
  return new Uint8Array(out as ArrayBuffer);
}

async function templateBytes(dataRows: string[][]): Promise<Uint8Array> {
  return workbookBytes((book) => {
    const sheet = book.addWorksheet(SPEC.sheetName);
    sheet.addRow(
      SPEC.columns.map((c) => (c.required ? `${c.label} *` : c.label)),
    );
    sheet.addRow(SPEC.columns.map((c) => c.example));
    sheet.addRow(SPEC.columns.map((c) => c.hint ?? ""));
    for (const row of dataRows) sheet.addRow(row);
  });
}

test("REM-017: a file over the byte cap is rejected before any parse is attempted", async () => {
  // Not a workbook at all: if the cap were checked after parsing, the error
  // would be an unzip/format error instead of the size message.
  const oversized = new Uint8Array(BULK_UPLOAD_MAX_BYTES + 1);
  await assert.rejects(
    () => parseBulkWorkbook(oversized, SPEC),
    (err: unknown) =>
      err instanceof BulkUploadError && /too large/i.test(err.message),
  );
});

test("REM-017: the byte cap is inclusive of files exactly at the limit (no false rejection)", async () => {
  // A limit of exactly the size of a valid workbook must still parse.
  const bytes = await templateBytes([
    ["Ravi Kumar", "ravi@example.com", "Ops"],
  ]);
  const rows = await parseBulkWorkbook(bytes, SPEC, {
    maxBytes: bytes.byteLength,
    maxRows: BULK_UPLOAD_MAX_ROWS,
  });
  assert.equal(rows.length, 2); // example row is kept; the caller drops it
});

test("REM-017: a file over the row cap is rejected", async () => {
  const bytes = await templateBytes([
    ["A", "a@example.com", "x"],
    ["B", "b@example.com", "x"],
    ["C", "c@example.com", "x"],
    ["D", "d@example.com", "x"],
  ]);
  await assert.rejects(
    () =>
      parseBulkWorkbook(bytes, SPEC, {
        maxBytes: BULK_UPLOAD_MAX_BYTES,
        maxRows: 3,
      }),
    (err: unknown) =>
      err instanceof BulkUploadError && /at most 3 rows/i.test(err.message),
  );
});

test("REM-017: garbage bytes under the cap produce a friendly error, not a stack trace", async () => {
  const garbage = new TextEncoder().encode("this is not a spreadsheet");
  await assert.rejects(
    () => parseBulkWorkbook(garbage, SPEC),
    (err: unknown) => err instanceof BulkUploadError,
  );
});

test("REM-017: a valid template parses, skipping the hint row and the Notes sheet", async () => {
  const bytes = await workbookBytes((book) => {
    const notes = book.addWorksheet("Notes");
    notes.addRow(["Read me first"]);
    const sheet = book.addWorksheet(SPEC.sheetName);
    sheet.addRow(["Full name *", "Work email *", "Team"]);
    sheet.addRow(["Asha Rao", "asha@example.com", "Platform"]);
    sheet.addRow(["Required", "Required", "Optional"]);
    sheet.addRow(["  Ravi Kumar  ", "ravi@example.com", ""]);
  });
  const rows = await parseBulkWorkbook(bytes, SPEC);
  assert.deepEqual(rows, [
    { name: "Asha Rao", email: "asha@example.com", team: "Platform" },
    { name: "Ravi Kumar", email: "ravi@example.com", team: "" },
  ]);
});

test("REM-017: a sheet whose headings do not match the spec is rejected", async () => {
  const bytes = await workbookBytes((book) => {
    const sheet = book.addWorksheet(SPEC.sheetName);
    sheet.addRow(["Something", "Else"]);
    sheet.addRow(["x", "y"]);
  });
  await assert.rejects(
    () => parseBulkWorkbook(bytes, SPEC),
    (err: unknown) =>
      err instanceof BulkUploadError && /column headings/i.test(err.message),
  );
});

test("REM-017: dates in cells come back as the cell's own yyyy-mm-dd", async () => {
  const dateSpec: BulkSpec = {
    ...SPEC,
    columns: [{ key: "joined", label: "Joined", example: "2026-01-01" }],
  };
  const bytes = await workbookBytes((book) => {
    const sheet = book.addWorksheet("Dates");
    sheet.addRow(["Joined"]);
    sheet.addRow(["2026-01-01"]);
    const cell = sheet.addRow([new Date(Date.UTC(2026, 0, 26))]).getCell(1);
    cell.numFmt = "yyyy-mm-dd";
  });
  const rows = await parseBulkWorkbook(bytes, dateSpec);
  assert.equal(rows[1]?.joined, "2026-01-26");
});

test("REM-017: gridToRows maps loosely matched headings and drops blank and hint rows", () => {
  const rows = gridToRows(
    [
      ["  full NAME* ", "WORK EMAIL", "team"],
      ["Required", "Required", "Optional"],
      ["", "", ""],
      ["Nia", "nia@example.com", 42],
    ],
    SPEC,
  );
  assert.deepEqual(rows, [
    { name: "Nia", email: "nia@example.com", team: "42" },
  ]);
});
