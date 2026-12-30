import type { BulkSpec } from "@/lib/bulk-upload";

export const EMPLOYEE_BULK_SPEC: BulkSpec = {
  key: "employees",
  title: "Bulk employee onboarding",
  fileName: "employee-onboarding-template.xlsx",
  sheetName: "Employees",
  columns: [
    { key: "name", label: "Name", required: true, example: "Priya Sharma" },
    {
      key: "email",
      label: "Email",
      required: true,
      example: "priya.sharma@example.com",
    },
    { key: "phone_number", label: "Phone Number", example: "+91 98765 43210" },
    {
      key: "employee_code",
      label: "Employee ID",
      required: true,
      example: "EMP-1042",
    },
    { key: "team", label: "Team", example: "General" },
    {
      key: "role",
      label: "Role",
      example: "employee",
      hint: "employee / team_lead / manager / hr_admin",
    },
    // No example or hint: templates downloaded before this column must still parse.
    { key: "gender", label: "Gender", example: "" },
    { key: "base_salary", label: "Base Salary", example: "60000" },
    {
      key: "reporting_manager_email",
      label: "Reporting Manager Email",
      example: "manager@example.com",
    },
    {
      key: "skip_level_manager_email",
      label: "Skip-Level Manager Email",
      example: "",
    },
    { key: "hr_contact_email", label: "HR Contact Email", example: "" },
    {
      key: "location_code",
      label: "Location Code",
      example: "HO",
      hint: "Optional. Blank uses Head Office",
    },
    {
      key: "join_date",
      label: "Join Date",
      required: true,
      example: "2026-09-01",
      hint: "YYYY-MM-DD",
    },
  ],
};

/** The values professional tax exemptions are compared with. */
export const GENDERS = ["female", "male", "other"] as const;

export const TEMPLATE_NOTES = [
  "Gender is optional: female, male or other. It only matters for professional tax exemptions.",
  "Name, Email and Employee ID are required. Email and Employee ID must be unique.",
  "Team must match an existing team name exactly — you can create missing teams on the review screen.",
  "Role must be one of: employee, team_lead, manager, hr_admin.",
  "Manager / skip-level / HR contact emails must belong to people who already have an account.",
  "Location Code is optional (HR / Admin only) and must match an active location code; blank means Head Office.",
  "Dates can be typed as DD/MM/YYYY (day first) or YYYY-MM-DD. Two-digit years are not accepted.",
  "Delete the example row and the hint row before uploading.",
];
