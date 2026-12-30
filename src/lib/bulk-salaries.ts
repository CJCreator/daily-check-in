import type { BulkSpec } from "@/lib/bulk-upload";

export const SALARY_BULK_SPEC: BulkSpec = {
  key: "salaries",
  title: "Bulk base salary update",
  fileName: "base-salary-template.xlsx",
  sheetName: "Salaries",
  columns: [
    { key: "employee_code", label: "Employee ID", example: "EMP-1042" },
    { key: "email", label: "Email", example: "priya.sharma@example.com" },
    {
      key: "base_salary",
      label: "Base Salary",
      required: true,
      example: "60000",
    },
    { key: "effective_from", label: "Effective From", example: "2026-10-01" },
  ],
};

export const SALARY_TEMPLATE_NOTES = [
  "Fill in Employee ID or Email — either one identifies the person. Fill in both and they must match.",
  "Base Salary is the full monthly amount, a plain number like 60000 (no currency symbol).",
  "Excel (.xlsx) and CSV files both work.",
  "Each new amount is saved as a dated salary revision from the Effective From date (today if left blank; the joining date for someone with no salary yet). A date inside a month already paid adds arrears to the next payroll run.",
  "Only HR / Admin can see or change base salary.",
  "Effective From can be typed as DD/MM/YYYY (day first) or YYYY-MM-DD. Two-digit years are not accepted.",
  "Delete the example row before uploading.",
];
