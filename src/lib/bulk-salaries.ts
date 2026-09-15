/** Column definition for the bulk base-salary update template. */

import type { BulkSpec } from "@/lib/bulk-upload";

export const SALARY_BULK_SPEC: BulkSpec = {
  key: "salaries",
  title: "Bulk base salary update",
  fileName: "base-salary-template.xlsx",
  sheetName: "Salaries",
  columns: [
    { key: "email", label: "Email", required: true, example: "priya.sharma@example.com" },
    { key: "employee_code", label: "Employee ID", example: "EMP-1042" },
    { key: "base_salary", label: "Base Salary", required: true, example: "60000" },
  ],
};

export const SALARY_TEMPLATE_NOTES = [
  "Email must belong to someone who already has an account here.",
  "Employee ID is optional — when filled it must match that person's ID, as a safety check.",
  "Base Salary is the full monthly amount, a plain number like 60000 (no currency symbol).",
  "Only HR / Admin can see or change base salary.",
  "Delete the example row and the hint row before uploading.",
];
