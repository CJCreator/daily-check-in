import type { Role } from "@/lib/roles";

export type Draft = {
  id?: string;
  name: string;
  email: string;
  /** The new address typed again, when someone changes their own. */
  confirm_email?: string;
  team_id: string;
  join_date: string;
  phone_number: string;
  employee_code: string;
  reporting_manager_id: string;
  skip_level_manager_id: string;
  hr_contact_id: string;
  location_id: string;
  /** Loaded and saved with the statutory details. */
  gender: string;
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
  /** Auth user id, or null when the person has not signed in yet. */
  user_id: string | null;
  /** Roles as stored when the dialog opened; `roles` is the edited set. */
  initial_roles: Role[];
  roles: Role[];
  /** Team as stored when the dialog opened; a change is applied through assignTeam. */
  initial_team_id: string;
  /** False when the viewer may not move this person between teams. */
  can_edit_team: boolean;
  /**
   * False when the statutory details (PAN, UAN, ESI, TDS, bank) were not loaded for this person.
   * Those fields are then left out of the save, so blanks never overwrite stored values.
   */
  statutory_loaded: boolean;
};

export const ASSIGNEE_ROLES: Role[] = [
  "employee",
  "team_lead",
  "manager",
  "hr_admin",
];
