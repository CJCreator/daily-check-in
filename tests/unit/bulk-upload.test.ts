import test from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import ExcelJS from "exceljs";

import type { BulkSpec } from "../../src/lib/bulk-upload";
import { gridToRows } from "../../src/lib/bulk-upload";
import {
  BULK_UPLOAD_MAX_BYTES,
  BULK_UPLOAD_MAX_ENTRY_BYTES,
  BULK_UPLOAD_MAX_ROWS,
  BULK_UPLOAD_MAX_UNCOMPRESSED_BYTES,
  BulkUploadError,
  decodeUploadPayload,
  parseBulkWorkbook,
  parseHeaderedWorkbook,
  readUploadRequest,
  specForKey,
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

type CraftedEntry = {
  name: string;
  data: Uint8Array;
  /** Uncompressed size written to the zip headers; defaults to the real size. */
  declaredSize?: number;
};

/**
 * Builds a deflated zip by hand so tests can craft entries whose real or
 * declared uncompressed size is far larger than their compressed size.
 */
function craftZip(entries: CraftedEntry[]): Uint8Array {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const packed = Buffer.from(deflateRawSync(entry.data));
    const usize = entry.declaredSize ?? entry.data.byteLength;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt32LE(packed.byteLength, 18);
    local.writeUInt32LE(usize, 22);
    local.writeUInt16LE(name.byteLength, 26);
    locals.push(local, name, packed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(packed.byteLength, 20);
    central.writeUInt32LE(usize, 24);
    central.writeUInt16LE(name.byteLength, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);

    offset += local.byteLength + name.byteLength + packed.byteLength;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.byteLength, 12);
  eocd.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, cd, eocd]));
}

const MB = 1024 * 1024;

test("REM-017S: a crafted workbook whose sheet expands past the per-entry cap is refused before parse", async () => {
  // ~25 MB of zeros deflates to a few tens of KB, so the compressed cap passes.
  const bomb = craftZip([
    {
      name: "xl/worksheets/sheet1.xml",
      data: new Uint8Array(BULK_UPLOAD_MAX_ENTRY_BYTES + MB),
    },
  ]);
  assert.ok(bomb.byteLength < BULK_UPLOAD_MAX_BYTES);
  await assert.rejects(
    () => parseBulkWorkbook(bomb, SPEC),
    (err: unknown) =>
      err instanceof BulkUploadError &&
      /too large once unpacked/i.test(err.message),
  );
});

test("REM-017S: an entry whose header understates its size is still refused by counting the real output", async () => {
  const bomb = craftZip([
    {
      name: "xl/worksheets/sheet1.xml",
      data: new Uint8Array(BULK_UPLOAD_MAX_ENTRY_BYTES + MB),
      declaredSize: 1,
    },
  ]);
  await assert.rejects(
    () => parseBulkWorkbook(bomb, SPEC),
    (err: unknown) =>
      err instanceof BulkUploadError &&
      /too large once unpacked/i.test(err.message),
  );
});

test("REM-017S: many entries that each pass the per-entry cap are refused once the total cap is crossed", async () => {
  const each = Math.floor(BULK_UPLOAD_MAX_ENTRY_BYTES * 0.9);
  const count = Math.ceil(BULK_UPLOAD_MAX_UNCOMPRESSED_BYTES / each) + 1;
  const bomb = craftZip(
    Array.from({ length: count }, (_, i) => ({
      name: `xl/extra${i}.xml`,
      data: new Uint8Array(each),
    })),
  );
  assert.ok(bomb.byteLength < BULK_UPLOAD_MAX_BYTES);
  await assert.rejects(
    () => parseBulkWorkbook(bomb, SPEC),
    (err: unknown) =>
      err instanceof BulkUploadError &&
      /too large once unpacked/i.test(err.message),
  );
});

test("REM-017S: a normal workbook passes the zip gate and yields identical rows", async () => {
  const dataRows: string[][] = Array.from({ length: 500 }, (_, i) => [
    `Person ${i}`,
    `person${i}@example.com`,
    i % 2 === 0 ? "Ops" : "Platform",
  ]);
  const bytes = await templateBytes(dataRows);
  const rows = await parseBulkWorkbook(bytes, SPEC);
  assert.equal(rows.length, dataRows.length + 1); // example row is kept
  assert.deepEqual(rows[0], {
    name: "Asha Rao",
    email: "asha@example.com",
    team: "Platform",
  });
  assert.deepEqual(rows[500], {
    name: "Person 499",
    email: "person499@example.com",
    team: "Platform",
  });
});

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

test("REM-017: a request whose base64 exceeds the byte cap is refused before any decode", () => {
  const tooLong = "A".repeat(Math.ceil(BULK_UPLOAD_MAX_BYTES / 3) * 4 + 4);
  assert.throws(
    () => readUploadRequest({ specKey: "test", contentBase64: tooLong }),
    (err: unknown) =>
      err instanceof BulkUploadError && /too large/i.test(err.message),
  );
});

test("REM-017: a decoded payload over the byte cap is rejected", () => {
  const oversized = Buffer.alloc(BULK_UPLOAD_MAX_BYTES + 1).toString("base64");
  assert.throws(
    () => decodeUploadPayload(oversized),
    (err: unknown) =>
      err instanceof BulkUploadError && /too large/i.test(err.message),
  );
});

test("REM-017: a payload that is not base64 is rejected with a friendly error", () => {
  assert.throws(
    () => decodeUploadPayload("%%% not base64 %%%"),
    (err: unknown) => err instanceof BulkUploadError,
  );
});

test("REM-017: a valid base64 payload round-trips to the original bytes", () => {
  const original = new TextEncoder().encode("Full name,Work email\nNia,n@x.io");
  const b64 = Buffer.from(original).toString("base64");
  assert.deepEqual(Array.from(decodeUploadPayload(b64)), Array.from(original));
});

test("REM-017: only registered upload types are accepted", () => {
  assert.equal(specForKey("employees").key, "employees");
  assert.equal(specForKey("salaries").key, "salaries");
  assert.throws(
    () => specForKey("__proto__"),
    (err: unknown) =>
      err instanceof BulkUploadError &&
      /unknown upload type/i.test(err.message),
  );
});

test("REM-017: a legacy .xls (OLE compound file) is refused with a save-as hint", async () => {
  const ole = new Uint8Array(512);
  ole.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  await assert.rejects(
    () => parseBulkWorkbook(ole, SPEC),
    (err: unknown) =>
      err instanceof BulkUploadError &&
      /\.xls files are not supported/i.test(err.message) &&
      /\.xlsx or \.csv/.test(err.message),
  );
});

test("REM-017: a CSV upload with a UTF-8 BOM parses, keeping leading zeros as text", async () => {
  const csv = "﻿Full name,Work email,Team\nNia,nia@example.com,007\n";
  const rows = await parseBulkWorkbook(new TextEncoder().encode(csv), SPEC);
  assert.deepEqual(rows, [
    { name: "Nia", email: "nia@example.com", team: "007" },
  ]);
});

test("REM-017: a sheet wider than the column cap is refused before its cells are read", async () => {
  const bytes = await workbookBytes((book) => {
    const sheet = book.addWorksheet(SPEC.sheetName);
    sheet.getCell(1, 201).value = "far away";
    sheet.getCell(1, 1).value = "Full name";
  });
  await assert.rejects(
    () => parseBulkWorkbook(bytes, SPEC),
    (err: unknown) =>
      err instanceof BulkUploadError && /too many columns/i.test(err.message),
  );
});

test("REM-017: a sheet taller than the scan cap is refused before its rows are read", async () => {
  const bytes = await workbookBytes((book) => {
    const sheet = book.addWorksheet(SPEC.sheetName);
    sheet.getCell(10_001, 1).value = "far below";
  });
  await assert.rejects(
    () => parseBulkWorkbook(bytes, SPEC),
    (err: unknown) =>
      err instanceof BulkUploadError && /at most 1000 rows/i.test(err.message),
  );
});

test("REM-017: the headed reader keeps the file's own headings and skips blank rows", async () => {
  const bytes = await workbookBytes((book) => {
    const sheet = book.addWorksheet("Holidays");
    sheet.addRow(["Date", "Name", "Optional"]);
    const dated = sheet.addRow([
      new Date(Date.UTC(2026, 0, 26)),
      "Republic Day",
      "No",
    ]);
    dated.getCell(1).numFmt = "yyyy-mm-dd";
    sheet.addRow(["", "", ""]);
    sheet.addRow(["2026-08-15", "Independence Day", "Yes"]);
  });
  const rows = await parseHeaderedWorkbook(bytes);
  assert.deepEqual(rows, [
    { Date: "2026-01-26", Name: "Republic Day", Optional: "No" },
    { Date: "2026-08-15", Name: "Independence Day", Optional: "Yes" },
  ]);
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
