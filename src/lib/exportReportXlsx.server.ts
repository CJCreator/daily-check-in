import ExcelJS from "exceljs";
import type { BulkSpec } from "@/lib/bulk-upload";

export async function buildAttendanceReportXlsx(
  header: string[],
  dataRows: (string | number)[][],
): Promise<string> {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Attendance");
  sheet.addRows([header, ...dataRows]);
  const buffer = await book.xlsx.writeBuffer();
  return Buffer.from(buffer).toString("base64");
}

export async function buildHolidaySampleXlsx(year: number): Promise<string> {
  const sampleData = [
    { Date: `${year}-01-26`, Name: "Republic Day", Optional: "No" },
    { Date: `${year}-08-15`, Name: "Independence Day", Optional: "No" },
    { Date: `${year}-10-02`, Name: "Gandhi Jayanti", Optional: "No" },
    { Date: `${year}-11-01`, Name: "Optional Festival", Optional: "Yes" },
  ];
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Holidays");
  sheet.addRows([
    ["Date", "Name", "Optional"],
    ...sampleData.map((r) => [r.Date, r.Name, r.Optional]),
  ]);
  const buffer = await book.xlsx.writeBuffer();
  return Buffer.from(buffer).toString("base64");
}

export async function buildBulkTemplateXlsx(
  spec: BulkSpec,
  notes: string[] = [],
): Promise<string> {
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

  const buffer = await book.xlsx.writeBuffer();
  return Buffer.from(buffer).toString("base64");
}
