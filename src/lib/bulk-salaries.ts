/** Column definition for the bulk base-salary update template. */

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
  ],
};

export const SALARY_TEMPLATE_NOTES = [
  "Fill in Employee ID or Email — either one identifies the person. Fill in both and they must match.",
  "Base Salary is the full monthly amount, a plain number like 60000 (no currency symbol).",
  "Excel (.xlsx) and CSV files both work.",
  "New amounts only apply to payroll runs created afterwards, never to a run already made.",
  "Only HR / Admin can see or change base salary.",
  "Delete the example row before uploading.",
];
