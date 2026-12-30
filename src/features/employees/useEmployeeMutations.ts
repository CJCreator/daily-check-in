import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";

import {
  saveEmployee as saveEmployeeFn,
  addEmployeeRole as addEmployeeRoleFn,
  removeEmployeeRole as removeEmployeeRoleFn,
  setTeamLead as setTeamLeadFn,
  assignTeam as assignTeamFn,
  createTeam as createTeamFn,
  updateTeamDepartment as updateTeamDepartmentFn,
  recordSalaryRevision as recordSalaryRevisionFn,
} from "@/lib/employee.functions";
import { formatInr } from "@/lib/format";
import { toastError } from "@/lib/friendly-error";
import { reasonRequired } from "@/lib/role-grants";
import { queryKeys } from "@/lib/queryKeys";
import { ROLE_LABEL } from "@/lib/roles";

import { announceSignIn } from "./sign-in-toasts";
import { diffRoles, pendingTeamChange } from "./employee-table-format";
import type { Draft } from "./types";

export function useEmployeeMutations({
  setDraft,
  setSalaryDraft,
  setTeamName,
  setTeamDepartment,
}: {
  setDraft: (d: Draft | null) => void;
  setSalaryDraft: (d: null) => void;
  setTeamName: (s: string) => void;
  setTeamDepartment: (s: string) => void;
}) {
  const queryClient = useQueryClient();
  const reviseSalaryFn = useServerFn(recordSalaryRevisionFn);
  const saveEmployeeServer = useServerFn(saveEmployeeFn);
  const addEmployeeRoleServer = useServerFn(addEmployeeRoleFn);
  const removeEmployeeRoleServer = useServerFn(removeEmployeeRoleFn);
  const setTeamLeadServer = useServerFn(setTeamLeadFn);
  const assignTeamServer = useServerFn(assignTeamFn);
  const createTeamServer = useServerFn(createTeamFn);
  const updateTeamDepartmentServer = useServerFn(updateTeamDepartmentFn);

  /**
   * Salary Revision: a new base salary with an effective date and a reason. A revision dated
   * into an already-paid month raises arrears (or a recovery) for the next draft payroll run.
   */
  const reviseSalary = useMutation({
    mutationFn: async ({
      id,
      amount,
      effectiveFrom,
      reason,
    }: {
      id: string;
      amount: string;
      effectiveFrom: string;
      reason: string;
    }) => {
      const trimmed = amount.trim();
      const value = Number(trimmed);
      if (trimmed === "" || !Number.isFinite(value) || value <= 0)
        throw new Error(
          "Enter the new monthly base salary in rupees, more than zero.",
        );
      return reviseSalaryFn({
        data: {
          employeeId: id,
          newBaseSalary: value,
          effectiveFrom,
          reason: reason.trim(),
        },
      });
    },
    onSuccess: (result) => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.statutory.baseSalaries(),
      });
      queryClient.invalidateQueries({ queryKey: ["employee-salary-history"] });
      queryClient.invalidateQueries({ queryKey: ["salary-as-of"] });
      setSalaryDraft(null);
      toast.success(
        result.inForceNow
          ? "Salary revised"
          : "Salary revision saved with a future effective date.",
      );
      for (const line of result.arrears) {
        const month = line.overtime ? `overtime in ${line.month}` : line.month;
        toast.info(
          line.direction === "credit"
            ? `Arrears of ${formatInr(line.amount, { decimals: "auto" })} for ${month} will be paid in the next draft payroll run.`
            : `A recovery of ${formatInr(line.amount, { decimals: "auto" })} for ${month} will be taken in the next draft payroll run.`,
        );
      }
    },
    onError: (e: unknown) => toastError(e, "Could not revise the salary."),
  });

  /**
   * Role changes go through the guarded add/remove role functions (the same
   * path Roles & access uses), one call per changed role. HR-level roles need
   * a written reason. Returns any warnings the server raised.
   */
  const applyRoleChanges = async (d: Draft): Promise<string[]> => {
    const { add, remove } = diffRoles(d.initial_roles, d.roles);
    if (add.length === 0 && remove.length === 0) return [];
    if (!d.user_id)
      throw new Error(
        "This person hasn't signed in yet, so no role can be set.",
      );
    const warnings: string[] = [];
    const changes = [
      ...add.map((role) => ({ role, checked: true })),
      ...remove.map((role) => ({ role, checked: false })),
    ];
    for (const { role, checked } of changes) {
      let reason: string | undefined;
      if (reasonRequired(role)) {
        const entered = window.prompt(
          `Reason for ${checked ? "giving" : "removing"} the ${ROLE_LABEL[role]} role for ${d.name}`,
        );
        if (!entered?.trim()) {
          throw new Error("A reason is required to change this role.");
        }
        reason = entered.trim();
      }
      const data = {
        userId: d.user_id,
        role,
        ...(reason ? { reason } : {}),
      };
      const result = checked
        ? await addEmployeeRoleServer({ data })
        : await removeEmployeeRoleServer({ data });
      warnings.push(...(result?.warnings ?? []));
    }
    return warnings;
  };

  const saveEmployee = useMutation({
    mutationFn: async (d: Draft) => {
      // A team move goes through the guarded assignTeam path (audited,
      // and it clears the lead of a team the person leaves), so the profile
      // write keeps the stored team and the move follows it.
      const teamChange = pendingTeamChange(d);
      // Statutory and bank fields are left out when their details never loaded, so a blank
      // here doesn't overwrite what is stored.
      const statutory =
        d.id && !d.statutory_loaded
          ? {}
          : {
              gender: d.gender || null,
              pan: d.pan.trim() || null,
              uan: d.uan.trim() || null,
              esi_number: d.esi_number.trim() || null,
              monthly_tds: d.monthly_tds.trim()
                ? Number(d.monthly_tds.trim())
                : 0,
              bank_name: d.bank_name.trim() || null,
              bank_account_number: d.bank_account_number.trim() || null,
              bank_ifsc: d.bank_ifsc.trim().toUpperCase() || null,
              bank_account_holder_name:
                d.bank_account_holder_name.trim() || null,
            };
      const payload = {
        ...(d.id ? { id: d.id } : {}),
        name: d.name.trim(),
        email: d.email.trim(),
        confirm_email: d.confirm_email?.trim(),
        redirect_to: `${window.location.origin}/set-password`,
        team_id: (teamChange ? d.initial_team_id : d.team_id) || null,
        join_date: d.join_date,
        phone_number: d.phone_number.trim() || null,
        employee_code: d.employee_code.trim() || null,
        reporting_manager_id: d.reporting_manager_id || null,
        skip_level_manager_id: d.skip_level_manager_id || null,
        hr_contact_id: d.hr_contact_id || null,
        location_id: d.location_id || null,
        is_pf_eligible: d.is_pf_eligible,
        pf_capped: d.pf_capped,
        is_esi_eligible: d.is_esi_eligible,
        ...statutory,
      };
      const saved = await saveEmployeeServer({ data: payload });
      if (teamChange) await assignTeamServer({ data: teamChange });
      // Roles are edited in the same dialog and applied on explicit
      // save, after the profile write succeeds.
      const warnings = await applyRoleChanges(d);
      return { saved: { ...saved, id: d.id }, warnings };
    },
    onSuccess: ({ saved, warnings }) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.employees() });
      queryClient.invalidateQueries({ queryKey: queryKeys.teams() });
      queryClient.invalidateQueries({
        queryKey: queryKeys.statutory.details(),
      });
      queryClient.invalidateQueries({ queryKey: ["bank-detail-changes"] });
      queryClient.invalidateQueries({ queryKey: queryKeys.roles() });
      queryClient.invalidateQueries({ queryKey: queryKeys.me() });
      queryClient.invalidateQueries({ queryKey: ["sign-in-email"] });
      setDraft(null);
      toast.success("Employee saved");
      announceSignIn(saved?.signIn, saved?.id ?? "");
      if (saved?.bankChange === "pending") {
        toast.info(
          "New bank details are waiting for approval. Someone else with salary permission must approve them before they apply.",
        );
      } else if (saved?.bankChange === "unavailable") {
        toast.warning(
          "Bank details weren't changed: bank detail approvals aren't switched on yet. Other details were saved.",
        );
      }
      if (saved?.ignoredFields && saved.ignoredFields.length > 0) {
        toast.warning(
          "PAN, monthly TDS and bank details weren't changed: that needs salary permission.",
        );
      }
      if (warnings.includes("last_hr_admin")) {
        toast.warning(
          "That was the last active HR user. Assign HR to someone.",
        );
      }
    },
    onError: (e: unknown) => {
      // A team or role step may have failed after the profile saved; refresh
      // so the dialog reopens with what actually stuck.
      queryClient.invalidateQueries({ queryKey: queryKeys.employees() });
      queryClient.invalidateQueries({ queryKey: queryKeys.teams() });
      queryClient.invalidateQueries({ queryKey: queryKeys.roles() });
      toastError(e, "Could not save this person.");
    },
  });

  const addTeam = useMutation({
    mutationFn: async ({
      name,
      department,
    }: {
      name: string;
      department?: string | null;
    }) => {
      await createTeamServer({ data: { name, department } });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.teams() });
      setTeamName("");
      setTeamDepartment("");
      toast.success("Team added");
    },
    onError: (e: unknown) => toastError(e, "Could not add the team."),
  });

  const updateTeamDepartment = useMutation({
    mutationFn: async ({
      teamId,
      department,
    }: {
      teamId: string;
      department: string | null;
    }) => {
      await updateTeamDepartmentServer({ data: { teamId, department } });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.teams() });
      toast.success("Team department updated");
    },
    onError: (e: unknown) => toastError(e, "Could not update the department."),
  });

  // Team lead (here) and team reassignment (in saveEmployee) go through HR-checked, audited
  // server functions.
  const setTeamLead = useMutation({
    mutationFn: async ({
      teamId,
      employeeId,
    }: {
      teamId: string;
      employeeId: string | null;
    }) => {
      await setTeamLeadServer({ data: { teamId, employeeId } });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.teams() });
      toast.success("Team lead updated");
    },
    onError: (e: unknown) => toastError(e, "Could not update the team lead."),
  });

  return {
    reviseSalary,
    saveEmployee,
    addTeam,
    updateTeamDepartment,
    setTeamLead,
  };
}
