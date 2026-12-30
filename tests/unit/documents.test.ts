import { describe, expect, test } from "bun:test";

import {
  MAX_DOCUMENT_BYTES,
  buildDocumentPath,
  daysBetween,
  expiryStatus,
  reminderWindowFor,
  sanitizeFileName,
  sniffContentType,
  validateDocumentFile,
} from "../../src/lib/documents";

const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
const EXE = new Uint8Array([0x4d, 0x5a, 0x90, 0x00]);

describe("validateDocumentFile", () => {
  test("accepts a PDF, PNG and JPEG whose bytes match", () => {
    expect(
      validateDocumentFile({
        contentType: "application/pdf",
        size: 6,
        bytes: PDF,
      }).ok,
    ).toBe(true);
    expect(
      validateDocumentFile({ contentType: "image/png", size: 9, bytes: PNG })
        .ok,
    ).toBe(true);
    expect(
      validateDocumentFile({ contentType: "image/jpeg", size: 4, bytes: JPG })
        .ok,
    ).toBe(true);
  });

  test("refuses an empty file and one over the limit", () => {
    expect(
      validateDocumentFile({ contentType: "application/pdf", size: 0 }).ok,
    ).toBe(false);
    expect(
      validateDocumentFile({
        contentType: "application/pdf",
        size: MAX_DOCUMENT_BYTES + 1,
      }).ok,
    ).toBe(false);
    expect(
      validateDocumentFile({
        contentType: "application/pdf",
        size: MAX_DOCUMENT_BYTES,
      }).ok,
    ).toBe(true);
  });

  test("refuses a file too big to reach the server through hosting", () => {
    const check = validateDocumentFile({
      contentType: "application/pdf",
      size: 3 * 1024 * 1024 + 1,
    });
    expect(check).toEqual({
      ok: false,
      error: "The file is larger than 3 MB.",
    });
  });

  test("refuses types outside the allow-list", () => {
    for (const t of ["text/html", "application/zip", "image/svg+xml", ""])
      expect(validateDocumentFile({ contentType: t, size: 10 }).ok).toBe(false);
  });

  test("refuses a file whose content is not what it claims", () => {
    expect(
      validateDocumentFile({
        contentType: "application/pdf",
        size: 4,
        bytes: EXE,
      }).ok,
    ).toBe(false);
    expect(
      validateDocumentFile({ contentType: "image/png", size: 6, bytes: PDF })
        .ok,
    ).toBe(false);
  });

  test("sniffContentType identifies each type and rejects others", () => {
    expect(sniffContentType(PDF)).toBe("application/pdf");
    expect(sniffContentType(PNG)).toBe("image/png");
    expect(sniffContentType(JPG)).toBe("image/jpeg");
    expect(sniffContentType(EXE)).toBeNull();
  });
});

describe("storage path", () => {
  test("is <employee_id>/<uuid>-<filename> and never escapes the folder", () => {
    const p = buildDocumentPath("emp-1", "uuid-1", "../../etc/pass wd.pdf");
    expect(p.startsWith("emp-1/uuid-1-")).toBe(true);
    expect(p.split("/").length).toBe(2);
    expect(p).not.toContain("..");
    expect(p).not.toContain(" ");
  });

  test("sanitizeFileName falls back and bounds the length", () => {
    expect(sanitizeFileName("///")).toBe("document");
    expect(
      sanitizeFileName("a".repeat(300) + ".pdf").length,
    ).toBeLessThanOrEqual(80);
  });
});

describe("expiry status", () => {
  const today = "2026-10-30";
  test("none, valid, expiring and expired", () => {
    expect(expiryStatus(null, today).state).toBe("none");
    expect(expiryStatus("2027-03-01", today).state).toBe("valid");
    expect(expiryStatus("2026-12-29", today)).toEqual({
      state: "expiring",
      daysLeft: 60,
    });
    expect(expiryStatus("2026-12-30", today).state).toBe("valid");
    expect(expiryStatus(today, today)).toEqual({
      state: "expiring",
      daysLeft: 0,
    });
    expect(expiryStatus("2026-10-29", today)).toEqual({
      state: "expired",
      daysLeft: -1,
    });
  });

  test("daysBetween crosses month and year ends", () => {
    expect(daysBetween("2026-12-31", "2027-01-01")).toBe(1);
    expect(daysBetween("2028-02-28", "2028-03-01")).toBe(2);
  });
});

describe("reminder windows", () => {
  const today = "2026-10-30";
  const on = (days: number) =>
    new Date(Date.UTC(2026, 9, 30 + days)).toISOString().slice(0, 10);

  test("nothing before the 30-day window", () => {
    expect(reminderWindowFor(on(31), today)).toBeNull();
    expect(reminderWindowFor(on(90), today)).toBeNull();
  });
  test("30, 7 and 0 on their days", () => {
    expect(reminderWindowFor(on(30), today)).toBe(30);
    expect(reminderWindowFor(on(7), today)).toBe(7);
    expect(reminderWindowFor(on(0), today)).toBe(0);
  });
  test("between windows a missed run still lands in the next window", () => {
    expect(reminderWindowFor(on(29), today)).toBe(30);
    expect(reminderWindowFor(on(8), today)).toBe(30);
    expect(reminderWindowFor(on(6), today)).toBe(7);
    expect(reminderWindowFor(on(1), today)).toBe(7);
  });
  test("an expired document is not reminded about", () => {
    expect(reminderWindowFor(on(-1), today)).toBeNull();
  });
});
