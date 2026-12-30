import { describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";

import { buildPdf, extractPdfText, type PdfLine } from "@/lib/pdf.server";

const latin1 = (pdf: Uint8Array) => Buffer.from(pdf).toString("latin1");
const pages = (pdf: Uint8Array) =>
  Number(/\/Type \/Pages .*?\/Count (\d+)/.exec(latin1(pdf))?.[1]);
const heights = (pdf: Uint8Array) =>
  [...latin1(pdf).matchAll(/([\d.-]+) Td/g)].map((m) => Number(m[1]));
// A4 with a 56 pt top margin and 24 pt at the foot holds 54 lines of 10 pt text (14 pt each).
const rows = (count: number): PdfLine[] =>
  Array.from({ length: count }, (_, i) => ({ kind: "text", text: `Row ${i}` }));

const PAYSLIP: PdfLine[] = [
  {
    kind: "image",
    jpegBytes: new Uint8Array([1, 2, 3]),
    width: 90,
    height: 36,
  },
  { kind: "gap", height: 4 },
  { kind: "text", text: "Payslip", bold: true, size: 14 },
  { kind: "rule" },
  { kind: "text", text: "Net pay ₹50,000", indent: 8 },
];

describe("a PDF that fits one page", () => {
  it("comes out exactly as before", () => {
    expect(createHash("sha256").update(buildPdf(PAYSLIP)).digest("hex")).toBe(
      "0b9bb6164cad5bed1b319c1b4c711863141d77cf9c9dedca372a0aac5ad8636f",
    );
  });

  it("stays one page when it is exactly full", () => {
    const pdf = buildPdf(rows(54));
    expect(pages(pdf)).toBe(1);
    expect(Math.min(...heights(pdf))).toBeGreaterThanOrEqual(24);
    expect(pages(buildPdf(rows(55)))).toBe(2);
  });
});

describe("a PDF longer than one page", () => {
  it("carries on to a second page and keeps every line inside the margin", () => {
    const pdf = buildPdf([...PAYSLIP, ...rows(60)]);
    expect(pages(pdf)).toBe(2);
    expect(Math.min(...heights(pdf))).toBeGreaterThanOrEqual(24);
    const text = extractPdfText(pdf);
    expect(text).toContain("Row 0");
    expect(text).toContain("Row 59");
  });

  it("says whose it is, for when, and the page number on the next page", () => {
    const text = extractPdfText(
      buildPdf(rows(60), "Asha, 2026-04-01 to 2026-04-30"),
    );
    expect(text).toContain("Asha, 2026-04-01 to 2026-04-30  |  page 2 of 2");
    expect(extractPdfText(buildPdf(rows(5), "Asha"))).not.toContain("page");
  });

  it("has a table of objects that points at each one", () => {
    const file = latin1(buildPdf(rows(120)));
    expect(pages(buildPdf(rows(120)))).toBe(3);
    const table = file.slice(file.indexOf("\nxref\n") + 1);
    [...table.matchAll(/^(\d{10}) 00000 n /gm)].forEach((entry, i) =>
      expect(file.slice(Number(entry[1])).startsWith(`${i + 1} 0 obj`)).toBe(
        true,
      ),
    );
  });
});
