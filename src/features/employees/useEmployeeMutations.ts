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
import { setBaseSalary } from "@/lib/payroll.functions";
import { reasonRequired } from "@/lib/role-grants";
import { queryKeys } from "@/lib/queryKeys";
import { ROLE_LABEL } from "@/lib/roles";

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
  const saveSalaryFn = useServerFn(setBaseSalary);
  const reviseSalaryFn = useServerFn(recordSalaryRevisionFn);
  const saveEmployeeServer = useServerFn(saveEmployeeFn);
  const addEmployeeRoleServer = useServerFn(addEmployeeRoleFn);
  const removeEmployeeRoleServer = useServerFn(removeEmployeeRoleFn);
  const setTeamLeadServer = useServerFn(setTeamLeadFn);
  const assignTeamServer = useServerFn(assignTeamFn);
  const createTeamServer = useServerFn(createTeamFn);
  const updateTeamDepartmentServer = useServerFn(updateTeamDepartmentFn);

  const saveSalary = useMutation({
    mutationFn: async ({ id, amount }: { id: string; amount: string }) => {
      const trimmed = amount.trim();
      return saveSalaryFn({
        data: {
          employeeId: id,
          amount: trimmed === "" ? null : Number(trimmed),
        },
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.statutory.baseSalaries(),
      });
      setSalaryDraft(null);
      toast.success("Base salary saved");
    },
    onError: (e: Error) => toast.error(e.message),
  });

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
          : "Salary revision saved. It takes effect on its effective date.",
      );
      const inr = new Intl.NumberFormat("en-IN", {
        style: "currency",
        currency: "INR",
      });
      for (const line of result.arrears) {
        toast.info(
          line.direction === "credit"
            ? `Arrears of ${inr.format(line.amount)} for ${line.month} will be paid in the next draft payroll run.`
            : `A recovery of ${inr.format(line.amount)} for ${line.month} will be taken in the next draft payroll run.`,
        );
      }
    },
    onError: (e: Error) => toast.error(e.message),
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
      // UIS-11: a team move goes through the guarded assignTeam path (audited,
      // and it clears the lead of a team the person leaves), so the profile
      // write keeps the stored team and the move follows it.
      const teamChange = pendingTeamChange(d);
      const payload = {
        ...(d.id ? { id: d.id } : {}),
        name: d.name.trim(),
        email: d.email.trim(),
        team_id: (teamChange ? d.initial_team_id : d.team_id) || null,
        join_date: d.join_date,
        phone_number: d.phone_number.trim() || null,
        employee_code: d.employee_code.trim() || null,
        reporting_manager_id: d.reporting_manager_id || null,
        skip_level_manager_id: d.skip_level_manager_id || null,
        hr_contact_id: d.hr_contact_id || null,
        location_id: d.location_id || null,
        pan: d.pan.trim() || null,
        uan: d.uan.trim() || null,
        esi_number: d.esi_number.trim() || null,
        is_pf_eligible: d.is_pf_eligible,
        pf_capped: d.pf_capped,
        is_esi_eligible: d.is_esi_eligible,
        monthly_tds: d.monthly_tds.trim() ? Number(d.monthly_tds.trim()) : 0,
        bank_name: d.bank_name.trim() || null,
        bank_account_number: d.bank_account_number.trim() || null,
        bank_ifsc: d.bank_ifsc.trim().toUpperCase() || null,
        bank_account_holder_name: d.bank_account_holder_name.trim() || null,
      };
      const saved = await saveEmployeeServer({ data: payload });
      if (teamChange) await assignTeamServer({ data: teamChange });
      // UIS-11: roles are edited in the same dialog and applied on explicit
      // save, after the profile write succeeds.
      const warnings = await applyRoleChanges(d);
      return { saved, warnings };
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
      setDraft(null);
      toast.success("Employee saved");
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
    onError: (e: Error) => {
      // A team or role step may have failed after the profile saved; refresh
      // so the dialog reopens with what actually stuck.
      queryClient.invalidateQueries({ queryKey: queryKeys.employees() });
      queryClient.invalidateQueries({ queryKey: queryKeys.teams() });
      queryClient.invalidateQueries({ queryKey: queryKeys.roles() });
      toast.error(e.message);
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
    onError: (e: Error) => toast.error(e.message),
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
    onError: (e: Error) => toast.error(e.message),
  });

  // F93/F18: team lead (here) and team reassignment (in saveEmployee) go
  // through HR-checked, audited server functions — this used to be a raw
  // `teams`/`employees` write straight from the browser with no validation at
  // all (any employee could be named lead of any team; team reassignment had
  // no server-side check).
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
    onError: (e: Error) => toast.error(e.message),
  });

  return {
    saveSalary,
    reviseSalary,
    saveEmployee,
    addTeam,
    updateTeamDepartment,
    setTeamLead,
  };
}
