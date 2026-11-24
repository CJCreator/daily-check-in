import {
  formatDays,
  SUMMARY_COLUMNS,
  type AttendanceCode,
  type Summary,
} from "@/lib/attendance";
import { downloadWorkbook } from "@/lib/bulk-upload";
import { isoDate } from "@/lib/month";
import type { Employee } from "@/lib/data";

import type { Cell } from "./types";

export interface ReportExportInput {
  rows: {
    employee: Employee;
    byDate: Map<string, Cell>;
    summary: Summary;
  }[];
  days: Date[];
  teamById: Map<string, string>;
  codeById: Map<string, AttendanceCode>;
  month: string;
}

export function exportCsv({
  rows,
  days,
  teamById,
  codeById,
  month,
}: ReportExportInput) {
  const header = [
    "Employee",
    "Team",
    ...days.map((d) => String(d.getDate())),
    ...SUMMARY_COLUMNS.map((c) => c.label),
  ];
  const lines = rows.map((row) => [
    row.employee.name,
    row.employee.team_id ? (teamById.get(row.employee.team_id) ?? "") : "",
    ...days.map((d) => {
      const cellValue = row.byDate.get(isoDate(d));
      if (!cellValue) return "";
      const short = codeById.get(cellValue.codeId)?.short_code ?? "";
      return cellValue.state === "approved"
        ? short
        : `${short} (${cellValue.state})`;
    }),
    ...SUMMARY_COLUMNS.map((c) => formatDays(row.summary[c.key])),
  ]);
  const sanitizeCsvCell = (val: unknown) => {
    let str = String(val ?? "");
    if (/^[=+\-@\t\r]/.test(str)) {
      str = `'${str}`;
    }
    return `"${str.replace(/"/g, '""')}"`;
  };
  const csv = [header, ...lines]
    .map((cells) => cells.map(sanitizeCsvCell).join(","))
    .join("\n");
  const url = URL.createObjectURL(
    new Blob([csv], { type: "text/csv;charset=utf-8;" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = `attendance-${month}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export async function exportExcel({
  rows,
  days,
  teamById,
  codeById,
  month,
}: ReportExportInput) {
  const header = [
    "Employee",
    "Employee ID",
    "Team",
    ...days.map((d) => String(d.getDate())),
    ...SUMMARY_COLUMNS.map((c) => c.label),
  ];
  const dataRows = rows.map((row) => [
    row.employee.name,
    row.employee.employee_code ?? "",
    row.employee.team_id ? (teamById.get(row.employee.team_id) ?? "") : "",
    ...days.map((d) => {
      const cellValue = row.byDate.get(isoDate(d));
      if (!cellValue) return "";
      const short = codeById.get(cellValue.codeId)?.short_code ?? "";
      return cellValue.state === "approved"
        ? short
        : `${short} (${cellValue.state})`;
    }),
    ...SUMMARY_COLUMNS.map((c) => formatDays(row.summary[c.key])),
  ]);
  const filename = `attendance-${month}.xlsx`;
  const { exportAttendanceReportXlsxFn } =
    await import("@/lib/exportReportXlsx.functions");
  const res = await exportAttendanceReportXlsxFn({
    data: { header, dataRows, filename },
  });
  await downloadWorkbook(res.base64, res.filename);
}
