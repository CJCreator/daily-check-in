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
      err instanceof BulkUploadError && /at most 500 rows/i.test(err.message),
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

/** One zip entry as raw bytes: its local record, and a builder for its central record. */
function zipPart(name: string, data: Uint8Array) {
  const nameBuf = Buffer.from(name, "utf8");
  const packed = Buffer.from(deflateRawSync(data));
  const usize = data.byteLength;
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(8, 8);
  header.writeUInt32LE(packed.byteLength, 18);
  header.writeUInt32LE(usize, 22);
  header.writeUInt16LE(nameBuf.byteLength, 26);
  const local = Buffer.concat([header, nameBuf, packed]);
  const central = (localOffset: number): Buffer => {
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(8, 10);
    c.writeUInt32LE(packed.byteLength, 20);
    c.writeUInt32LE(usize, 24);
    c.writeUInt16LE(nameBuf.byteLength, 28);
    c.writeUInt32LE(localOffset, 42);
    return Buffer.concat([c, nameBuf]);
  };
  return { local, central, centralSize: 46 + nameBuf.byteLength };
}

function endRecord(count: number, cdSize: number, cdOffset: number): Buffer {
  const e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0);
  e.writeUInt16LE(count, 8);
  e.writeUInt16LE(count, 10);
  e.writeUInt32LE(cdSize, 12);
  e.writeUInt32LE(cdOffset, 16);
  return e;
}

const NOT_CANONICAL = /not laid out like a standard/i;

test("REM-017Z: a prefixed archive whose count=1 central record hides a second, large entry is refused", async () => {
  // Bytes ahead of the archive: the gate reads its entry at raw offsets, while
  // the zip reader shifts every read by the gap after the central directory.
  // The gate sees only the small entry; the zip reader sees the large one.
  const prefix = Buffer.alloc(64);
  prefix.writeUInt32LE(0x04034b50, 0); // "PK\3\4" so the upload is treated as a zip
  const small = zipPart("xl/ok.xml", Buffer.from("<x/>"));
  const big = zipPart("xl/worksheets/sheet1.xml", new Uint8Array(25 * MB));
  const aRaw = prefix.byteLength;
  const bRaw = aRaw + small.local.byteLength;
  const cdStart = bRaw + big.local.byteLength;
  const cdA = small.central(aRaw);
  // Shifted by the size of cdA, which is where the zip reader looks.
  const cdB = big.central(bRaw - small.centralSize);
  const bytes = new Uint8Array(
    Buffer.concat([
      prefix,
      small.local,
      big.local,
      cdA,
      cdB,
      endRecord(1, big.centralSize, cdStart),
    ]),
  );
  await assert.rejects(
    () => parseBulkWorkbook(bytes, SPEC),
    (err: unknown) =>
      err instanceof BulkUploadError && NOT_CANONICAL.test(err.message),
  );
});

test("REM-017Z: two central-directory records under a count of 1 are refused", async () => {
  const small = zipPart("xl/ok.xml", Buffer.from("<x/>"));
  const big = zipPart("xl/worksheets/sheet1.xml", new Uint8Array(25 * MB));
  const bRaw = small.local.byteLength;
  const cdStart = bRaw + big.local.byteLength;
  const bytes = new Uint8Array(
    Buffer.concat([
      small.local,
      big.local,
      small.central(0),
      big.central(bRaw),
      endRecord(1, small.centralSize + big.centralSize, cdStart),
    ]),
  );
  await assert.rejects(
    () => parseBulkWorkbook(bytes, SPEC),
    (err: unknown) =>
      err instanceof BulkUploadError && NOT_CANONICAL.test(err.message),
  );
});

test("REM-017Z: a zip64 locator before the end record is refused", async () => {
  const entry = zipPart("xl/ok.xml", Buffer.from("<x/>"));
  const locator = Buffer.alloc(20);
  locator.writeUInt32LE(0x07064b50, 0);
  const cdStart = entry.local.byteLength;
  const bytes = new Uint8Array(
    Buffer.concat([
      entry.local,
      entry.central(0),
      locator,
      endRecord(1, entry.centralSize, cdStart),
    ]),
  );
  await assert.rejects(
    () => parseBulkWorkbook(bytes, SPEC),
    (err: unknown) =>
      err instanceof BulkUploadError && NOT_CANONICAL.test(err.message),
  );
});

test("REM-017Z: a zip64 count marker in the end record is refused", async () => {
  const entry = zipPart("xl/ok.xml", Buffer.from("<x/>"));
  const cdStart = entry.local.byteLength;
  const eocd = endRecord(1, entry.centralSize, cdStart);
  eocd.writeUInt16LE(0xffff, 8);
  eocd.writeUInt16LE(0xffff, 10);
  const bytes = new Uint8Array(
    Buffer.concat([entry.local, entry.central(0), eocd]),
  );
  await assert.rejects(
    () => parseBulkWorkbook(bytes, SPEC),
    (err: unknown) =>
      err instanceof BulkUploadError && NOT_CANONICAL.test(err.message),
  );
});

test("REM-017Z: bytes before the first local header are refused even when every offset agrees", async () => {
  // Offsets are written from the start of the file, so the gate and the zip
  // reader agree. The archive still does not start at offset 0.
  const prefix = Buffer.alloc(16);
  prefix.writeUInt32LE(0x04034b50, 0);
  const entry = zipPart("xl/ok.xml", Buffer.from("<x/>"));
  const localRaw = prefix.byteLength;
  const cdStart = localRaw + entry.local.byteLength;
  const bytes = new Uint8Array(
    Buffer.concat([
      prefix,
      entry.local,
      entry.central(localRaw),
      endRecord(1, entry.centralSize, cdStart),
    ]),
  );
  await assert.rejects(
    () => parseBulkWorkbook(bytes, SPEC),
    (err: unknown) =>
      err instanceof BulkUploadError && NOT_CANONICAL.test(err.message),
  );
});

test("the reader stops at the same number of rows the server accepts", async () => {
  const bytes = await workbookBytes((book) => {
    const sheet = book.addWorksheet("Sheet1");
    sheet.addRow(["name"]);
    for (let i = 0; i < 501; i++) sheet.addRow([`Person ${i}`]);
  });
  await assert.rejects(
    () => parseHeaderedWorkbook(bytes),
    (err: unknown) =>
      err instanceof BulkUploadError && /at most 500 rows/i.test(err.message),
  );
});

test("a spreadsheet too big to reach the server through hosting is refused by size", () => {
  assert.throws(
    () =>
      decodeUploadPayload("A".repeat(Math.ceil((3.5 * 1024 * 1024) / 3) * 4)),
    /too large/i,
  );
});
