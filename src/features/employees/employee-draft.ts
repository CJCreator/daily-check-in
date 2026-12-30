import type { Employee } from "@/lib/data";
import type { listStatutoryDetails } from "@/lib/employee.functions";
import type { Role } from "@/lib/roles";

import type { Draft } from "./types";

export type StatutoryRow = Awaited<
  ReturnType<typeof listStatutoryDetails>
>[number];

/**
 * Where the statutory and bank details stand for the open form. `not_permitted` is a viewer
 * without salary permission, who can never see them; the server reports what it drops.
 */
export type StatutoryStatus = "loading" | "error" | "ready" | "not_permitted";

export const STATUTORY_LOADING_REASON = "Loading tax and bank details";
export const STATUTORY_ERROR_REASON =
  "Tax and bank details could not be loaded. Close and open this form to try again.";

/** Why the PAN, UAN, ESI, TDS and bank fields cannot be edited yet, or null when they can. */
export function statutoryLockReason({
  draft,
  status,
}: {
  draft: Pick<Draft, "id" | "statutory_loaded">;
  status: StatutoryStatus;
}): string | null {
  if (!draft.id || draft.statutory_loaded) return null;
  if (status === "not_permitted") return null;
  if (status === "error") return STATUTORY_ERROR_REASON;
  return STATUTORY_LOADING_REASON;
}

function statutoryFields(statutory: StatutoryRow | undefined) {
  return {
    pan: statutory?.pan ?? "",
    uan: statutory?.uan ?? "",
    esi_number: statutory?.esi_number ?? "",
    monthly_tds: String(statutory?.monthly_tds ?? ""),
    bank_name: statutory?.bank_name ?? "",
    bank_account_number: statutory?.bank_account_number ?? "",
    bank_ifsc: statutory?.bank_ifsc ?? "",
    bank_account_holder_name: statutory?.bank_account_holder_name ?? "",
  };
}

/** The same draft with the statutory details filled in, once they have loaded. */
export function withStatutoryDetails(
  draft: Draft,
  statutory: StatutoryRow,
): Draft {
  return { ...draft, ...statutoryFields(statutory), statutory_loaded: true };
}

/**
 * The edit form's starting values for one person. The table's Edit button and the
 * profile dialog's Edit button both use this, so the two always open the same form.
 */
export function buildEmployeeDraft({
  employee,
  roles,
  canEditTeam,
  statutory,
}: {
  employee: Employee;
  roles: Role[];
  canEditTeam: boolean;
  statutory: StatutoryRow | undefined;
}): Draft {
  return {
    id: employee.id,
    user_id: employee.user_id ?? null,
    initial_roles: roles,
    roles,
    can_edit_team: canEditTeam,
    name: employee.name,
    email: employee.email,
    team_id: employee.team_id ?? "",
    initial_team_id: employee.team_id ?? "",
    join_date: employee.join_date,
    phone_number: employee.phone_number ?? "",
    employee_code: employee.employee_code ?? "",
    reporting_manager_id: employee.reporting_manager_id ?? "",
    skip_level_manager_id: employee.skip_level_manager_id ?? "",
    hr_contact_id: employee.hr_contact_id ?? "",
    location_id: employee.location_id ?? "",
    is_pf_eligible: employee.is_pf_eligible ?? true,
    pf_capped: employee.pf_capped ?? true,
    is_esi_eligible: employee.is_esi_eligible ?? true,
    ...statutoryFields(statutory),
    statutory_loaded: statutory !== undefined,
  };
}

/**
 * Splits a selection into the people still shown by the current filters and the count
 * hidden by them. Hidden people are never notified.
 */
export function splitSelection(
  selected: readonly string[],
  visibleIds: ReadonlySet<string>,
  knownIds: ReadonlySet<string>,
): { visible: string[]; hiddenCount: number } {
  const visible: string[] = [];
  let hiddenCount = 0;
  for (const id of selected) {
    if (visibleIds.has(id)) visible.push(id);
    else if (knownIds.has(id)) hiddenCount += 1;
  }
  return { visible, hiddenCount };
}
