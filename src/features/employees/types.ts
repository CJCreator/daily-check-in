import type { Role } from "@/lib/roles";

export type Draft = {
  id?: string;
  name: string;
  email: string;
  team_id: string;
  join_date: string;
  phone_number: string;
  employee_code: string;
  reporting_manager_id: string;
  skip_level_manager_id: string;
  hr_contact_id: string;
  location_id: string;
  pan: string;
  uan: string;
  esi_number: string;
  is_pf_eligible: boolean;
  pf_capped: boolean;
  is_esi_eligible: boolean;
  monthly_tds: string;
  bank_name: string;
  bank_account_number: string;
  bank_ifsc: string;
  bank_account_holder_name: string;
};

export const ASSIGNEE_ROLES: Role[] = [
  "employee",
  "team_lead",
  "manager",
  "hr_admin",
];
