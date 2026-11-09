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
 * Zip bombs: before exceljs loads a .xlsx, the zip central directory is read and
 * every entry's declared size is checked against a per-entry cap and a total cap.
 * Each entry is then inflated through a counting stream that stops at the cap, so
 * a header that understates the real size cannot get past the gate. Only a
 * workbook inside both caps is handed to exceljs, which still materialises the
 * sheets it reads; the caps bound that materialisation.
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

/** Largest decompressed size allowed for one zip entry (sheet XML, shared strings, styles). */
export const BULK_UPLOAD_MAX_ENTRY_BYTES = 20 * 1024 * 1024;
/** Largest decompressed size allowed across all zip entries of one workbook. */
export const BULK_UPLOAD_MAX_UNCOMPRESSED_BYTES = 50 * 1024 * 1024;
/** A workbook has a handful of parts; more than this is not a workbook we will unpack. */
const MAX_ZIP_ENTRIES = 500;

export type BulkUploadLimits = {
  maxBytes: number;
  maxRows: number;
  maxEntryBytes?: number;
  maxUncompressedBytes?: number;
};

export class BulkUploadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BulkUploadError";
  }
}

const DEFAULT_LIMITS: BulkUploadLimits = {
  maxBytes: BULK_UPLOAD_MAX_BYTES,
  maxRows: BULK_UPLOAD_MAX_ROWS,
  maxEntryBytes: BULK_UPLOAD_MAX_ENTRY_BYTES,
  maxUncompressedBytes: BULK_UPLOAD_MAX_UNCOMPRESSED_BYTES,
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

function unpackedTooLargeError(): BulkUploadError {
  const entryMb = Math.round(BULK_UPLOAD_MAX_ENTRY_BYTES / (1024 * 1024));
  const totalMb = Math.round(
    BULK_UPLOAD_MAX_UNCOMPRESSED_BYTES / (1024 * 1024),
  );
  return new BulkUploadError(
    `That file is too large once unpacked (limit ${entryMb} MB per sheet, ${totalMb} MB in total). Remove unused rows or split it into smaller files.`,
  );
}

/** The archive is valid zip data but not the canonical layout this gate can verify. */
function nonCanonicalError(): BulkUploadError {
  return new BulkUploadError(
    "That file is not laid out like a standard .xlsx workbook. Save it again as .xlsx or .csv and try again.",
  );
}

function unreadableError(): BulkUploadError {
  return new BulkUploadError(
    "We could not read that file. Save it as .xlsx or .csv and try again.",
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

type ZipEntry = {
  name: string;
  method: number;
  packedSize: number;
  declaredSize: number;
  localOffset: number;
};

const ZIP_EOCD_SIG = 0x06054b50;
const ZIP_CENTRAL_SIG = 0x02014b50;
const ZIP_LOCAL_SIG = 0x04034b50;
const ZIP_METHOD_STORED = 0;
const ZIP_METHOD_DEFLATE = 8;
const ZIP_ZIP64_LOCATOR_SIG = 0x07064b50;
const ZIP_EXTRA_ZIP64_ID = 0x0001;

/**
 * True when an extra-field block carries a zip64 record. Zip64 is refused: a
 * spreadsheet does not need it, and the zip reader treats it differently.
 */
function hasZip64Extra(view: DataView, start: number, length: number): boolean {
  const end = start + length;
  for (let p = start; p + 4 <= end;) {
    if (view.getUint16(p, true) === ZIP_EXTRA_ZIP64_ID) return true;
    p += 4 + view.getUint16(p + 2, true);
  }
  return false;
}

/**
 * Reads the zip central directory and refuses any layout the zip reader could
 * read differently from this gate. exceljs loads through JSZip, which shifts all
 * reads by the bytes between the central directory and the end record, and reads
 * every central record whose signature matches, whatever the declared count.
 * Only the canonical layout is accepted: the central directory fills exactly
 * cdOffset..end record, holds exactly `count` records, the archive starts at
 * offset 0, and every entry's local header and data lie before the directory.
 */
function readZipDirectory(bytes: Uint8Array): ZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The end-of-central-directory record sits at the end, after at most a 64 KB comment.
  const lowest = Math.max(0, bytes.byteLength - 22 - 0xffff);
  let eocd = -1;
  for (let i = bytes.byteLength - 22; i >= lowest; i--) {
    if (view.getUint32(i, true) === ZIP_EOCD_SIG) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw unreadableError();

  // A zip64 archive has a locator immediately before the end record.
  if (eocd >= 20 && view.getUint32(eocd - 20, true) === ZIP_ZIP64_LOCATOR_SIG) {
    throw nonCanonicalError();
  }
  const diskNumber = view.getUint16(eocd + 4, true);
  const diskWithCentralDir = view.getUint16(eocd + 6, true);
  const countOnDisk = view.getUint16(eocd + 8, true);
  const count = view.getUint16(eocd + 10, true);
  const cdSize = view.getUint32(eocd + 12, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  if (
    count === 0xffff ||
    countOnDisk === 0xffff ||
    cdSize === 0xffffffff ||
    cdOffset === 0xffffffff
  ) {
    throw nonCanonicalError();
  }
  if (diskNumber !== 0 || diskWithCentralDir !== 0 || countOnDisk !== count) {
    throw nonCanonicalError();
  }
  if (count > MAX_ZIP_ENTRIES) {
    throw new BulkUploadError(
      "That file has too many internal parts to be a workbook. Save it again as .xlsx or .csv.",
    );
  }
  // No bytes may sit between the central directory and the end record.
  if (cdOffset + cdSize !== eocd) throw nonCanonicalError();

  const decoder = new TextDecoder();
  const entries: ZipEntry[] = [];
  let pos = cdOffset;
  for (let i = 0; i < count; i++) {
    if (pos + 46 > eocd || view.getUint32(pos, true) !== ZIP_CENTRAL_SIG) {
      throw unreadableError();
    }
    const nameLength = view.getUint16(pos + 28, true);
    const extraLength = view.getUint16(pos + 30, true);
    const commentLength = view.getUint16(pos + 32, true);
    const nameStart = pos + 46;
    const extraStart = nameStart + nameLength;
    const recordEnd = extraStart + extraLength + commentLength;
    if (recordEnd > eocd) throw unreadableError();
    if (hasZip64Extra(view, extraStart, extraLength)) {
      throw nonCanonicalError();
    }
    const localOffset = view.getUint32(pos + 42, true);
    const packedSize = view.getUint32(pos + 20, true);
    // The local header and its data must lie wholly inside the archive body.
    if (localOffset + 30 > cdOffset) throw nonCanonicalError();
    const localDataEnd =
      localOffset +
      30 +
      view.getUint16(localOffset + 26, true) +
      view.getUint16(localOffset + 28, true) +
      packedSize;
    if (localDataEnd > cdOffset) throw nonCanonicalError();
    entries.push({
      name: decoder.decode(bytes.subarray(nameStart, extraStart)),
      method: view.getUint16(pos + 10, true),
      packedSize,
      declaredSize: view.getUint32(pos + 24, true),
      localOffset,
    });
    pos = recordEnd;
  }
  // Records beyond `count` that the zip reader would also read.
  if (pos !== eocd) throw nonCanonicalError();

  // The archive starts at offset 0: no bytes ahead of its first local header.
  if (view.getUint32(0, true) !== ZIP_LOCAL_SIG) throw nonCanonicalError();
  if (
    entries.length > 0 &&
    entries.reduce((min, e) => Math.min(min, e.localOffset), Infinity) !== 0
  ) {
    throw nonCanonicalError();
  }
  return entries;
}

/**
 * Counts the bytes an entry inflates to, stopping as soon as the count passes
 * the cap. The output is discarded, so memory stays at one chunk.
 */
async function inflatedSizeUpTo(
  bytes: Uint8Array,
  entry: ZipEntry,
  cap: number,
): Promise<number> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const local = entry.localOffset;
  if (local + 30 > bytes.byteLength) throw unreadableError();
  if (view.getUint32(local, true) !== ZIP_LOCAL_SIG) throw unreadableError();
  const dataStart =
    local +
    30 +
    view.getUint16(local + 26, true) +
    view.getUint16(local + 28, true);
  // A copy of at most one entry's packed bytes, typed for the decompression stream.
  const packed = bytes.slice(dataStart, dataStart + entry.packedSize);
  if (packed.byteLength !== entry.packedSize) throw unreadableError();

  if (entry.method === ZIP_METHOD_STORED) return packed.byteLength;
  if (entry.method !== ZIP_METHOD_DEFLATE) throw unreadableError();

  const source = new ReadableStream<BufferSource>({
    start(controller) {
      controller.enqueue(packed);
      controller.close();
    },
  });
  const reader = source
    .pipeThrough(new DecompressionStream("deflate-raw"))
    .getReader();
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return total;
      total += value.byteLength;
      if (total > cap) return total;
    }
  } catch {
    throw unreadableError();
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

/**
 * Refuses a zip-format workbook whose entries, declared or actual, exceed the
 * per-entry or total uncompressed cap. Runs before exceljs sees any byte.
 */
async function assertUnpackedWithinLimits(
  bytes: Uint8Array,
  limits: BulkUploadLimits,
): Promise<void> {
  const maxEntry = limits.maxEntryBytes ?? BULK_UPLOAD_MAX_ENTRY_BYTES;
  const maxTotal =
    limits.maxUncompressedBytes ?? BULK_UPLOAD_MAX_UNCOMPRESSED_BYTES;
  const entries = readZipDirectory(bytes);

  // Declared sizes come from the headers and are checked first, so an honest
  // oversized archive is refused without inflating anything.
  let declaredTotal = 0;
  for (const entry of entries) {
    if (entry.declaredSize > maxEntry) throw unpackedTooLargeError();
    declaredTotal += entry.declaredSize;
    if (declaredTotal > maxTotal) throw unpackedTooLargeError();
  }

  // Headers can lie, so the real output is counted, stopping at the cap.
  let actualTotal = 0;
  for (const entry of entries) {
    const size = await inflatedSizeUpTo(bytes, entry, maxEntry);
    if (size > maxEntry) throw unpackedTooLargeError();
    actualTotal += size;
    if (actualTotal > maxTotal) throw unpackedTooLargeError();
  }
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

  const isZip = startsWith(data, ZIP_MAGIC);
  // The unpacked-size gate runs before exceljs is given any byte of the workbook.
  if (isZip) await assertUnpackedWithinLimits(data, limits);

  const book = new ExcelJS.Workbook();
  try {
    if (isZip) {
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
    throw unreadableError();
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
