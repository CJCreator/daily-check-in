import { describe, expect, it } from "bun:test";

import {
  buildPdf,
  escapeText,
  extractPdfText,
  type PdfLine,
} from "../../src/lib/pdf.server";

describe("WP6 / F30: PDF Unicode Font and Character Rendering", () => {
  it("escapeText does not corrupt Unicode or replace with ?", () => {
    const raw = "Şrí Ünnikrishnan / रोहन ₹ 50,000";
    const escaped = escapeText(raw);
    expect(escaped).not.toContain("?");
    expect(escaped).toContain("Şrí Ünnikrishnan / रोहन");
    expect(escaped).toContain("₹");
  });

  it("buildPdf renders Unicode text and ₹ symbol, accurately extracted by extractPdfText", () => {
    const testEmployeeName = "Şrí Ünnikrishnan / रोहन";
    const testSalary = "Net pay ₹ 75,000.00";

    const lines: PdfLine[] = [
      { kind: "text", text: testEmployeeName, size: 14, bold: true },
      { kind: "gap", height: 10 },
      { kind: "rule" },
      { kind: "text", text: testSalary, size: 12, bold: true },
    ];

    const pdfBytes = buildPdf(lines);
    expect(pdfBytes.byteLength).toBeGreaterThan(100);

    const extracted = extractPdfText(pdfBytes);

    // Exact characters must be preserved without ? corruption
    expect(extracted).toContain("Şrí Ünnikrishnan / रोहन");
    expect(extracted).toContain("₹");
    expect(extracted).toContain("75,000.00");
    expect(extracted).not.toContain("?");
  });

  it("includes ToUnicode CMap and Type0 font objects in the PDF stream", () => {
    const lines: PdfLine[] = [
      { kind: "text", text: "Accented Test: Crème Brûlée, ₹ 450", size: 10 },
    ];

    const pdfBytes = buildPdf(lines);
    const pdfString = new TextDecoder("latin1").decode(pdfBytes);

    expect(pdfString).toContain("/Type /Font");
    expect(pdfString).toContain("/Subtype /Type0");
    expect(pdfString).toContain("/ToUnicode");
    expect(pdfString).toContain("/CIDInit /ProcSet findresource begin");
    expect(pdfString).toContain("begincmap");
  });

  it("renders a full payslip mock with Unicode employee name and ₹ symbols", async () => {
    // Dynamic import to mirror how payroll.functions renders payslip PDFs
    const samplePayslipLines: PdfLine[] = [
      { kind: "text", text: "KIRO TECH PVT LTD", size: 14, bold: true },
      { kind: "text", text: "Payslip for September 2026", size: 10 },
      { kind: "rule" },
      { kind: "text", text: "Şrí Ünnikrishnan / रोहन", size: 13, bold: true },
      { kind: "text", text: "Team: Core Engineering", size: 10 },
      { kind: "gap", height: 8 },
      { kind: "rule" },
      { kind: "text", text: "Earnings", size: 11, bold: true },
      {
        kind: "text",
        text: "Base salary        ₹ 1,00,000.00",
        size: 10,
        indent: 8,
      },
      {
        kind: "text",
        text: "Gross pay          ₹ 1,00,000.00",
        size: 10,
        indent: 8,
        bold: true,
      },
      { kind: "rule" },
      {
        kind: "text",
        text: "Net pay ₹ 87,500.00",
        size: 13,
        bold: true,
        indent: 8,
      },
    ];

    const pdfBytes = buildPdf(samplePayslipLines);
    expect(pdfBytes.byteLength).toBeGreaterThan(500);

    const extracted = extractPdfText(pdfBytes);
    expect(extracted).toContain("Şrí Ünnikrishnan / रोहन");
    expect(extracted).toContain("₹ 1,00,000.00");
    expect(extracted).toContain("Net pay ₹ 87,500.00");
  });
});
