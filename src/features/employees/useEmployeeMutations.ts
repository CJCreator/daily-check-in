import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";

import type { Employee } from "@/lib/data";
import {
  saveEmployee as saveEmployeeFn,
  addEmployeeRole as addEmployeeRoleFn,
  removeEmployeeRole as removeEmployeeRoleFn,
  setTeamLead as setTeamLeadFn,
  assignTeam as assignTeamFn,
  createTeam as createTeamFn,
  updateTeamDepartment as updateTeamDepartmentFn,
} from "@/lib/employee.functions";
import { setBaseSalary } from "@/lib/payroll.functions";
import { reasonRequired } from "@/lib/role-grants";
import { ROLE_LABEL, type Role } from "@/lib/roles";
import { queryKeys } from "@/lib/queryKeys";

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

  const saveEmployee = useMutation({
    mutationFn: async (d: Draft) => {
      const payload = {
        ...(d.id ? { id: d.id } : {}),
        name: d.name.trim(),
        email: d.email.trim(),
        team_id: d.team_id || null,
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
      return saveEmployeeServer({ data: payload });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.employees() });
      queryClient.invalidateQueries({
        queryKey: queryKeys.statutory.details(),
      });
      setDraft(null);
      toast.success("Employee saved");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // D6: checkbox-style multi-role assignment — checking a role adds it
  // (additively, alongside any roles already held) and unchecking removes
  // it, instead of the old single-select that replaced the whole role set.
  const toggleRole = useMutation({
    mutationFn: async ({
      employee,
      role,
      checked,
    }: {
      employee: Employee;
      role: Role;
      checked: boolean;
    }) => {
      if (!employee.user_id)
        throw new Error(
          "This person hasn't signed in yet, so no role can be set.",
        );
      // Changing the HR role needs a written reason (the Roles & access rules).
      let reason: string | undefined;
      if (reasonRequired(role)) {
        const entered = window.prompt(
          `Reason for ${checked ? "giving" : "removing"} the ${ROLE_LABEL[role]} role for ${employee.name}`,
        );
        if (!entered?.trim()) {
          throw new Error("A reason is required to change this role.");
        }
        reason = entered.trim();
      }
      const data = {
        userId: employee.user_id,
        role,
        ...(reason ? { reason } : {}),
      };
      return checked
        ? addEmployeeRoleServer({ data })
        : removeEmployeeRoleServer({ data });
    },
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.roles() });
      queryClient.invalidateQueries({ queryKey: queryKeys.me() });
      toast.success("Role updated");
      if (result?.warnings?.includes("last_hr_admin")) {
        toast.warning(
          "That was the last active HR user. Assign HR to someone.",
        );
      }
    },
    onError: (e: Error) => toast.error(e.message),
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

  // F93/F18: both go through HR-checked, audited server functions now —
  // this used to be a raw `teams`/`employees` write straight from the
  // browser with no validation at all (any employee could be named lead of
  // any team; team reassignment had no server-side check).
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

  const assignTeam = useMutation({
    mutationFn: async ({
      employeeId,
      teamId,
    }: {
      employeeId: string;
      teamId: string | null;
    }) => {
      await assignTeamServer({ data: { employeeId, teamId } });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.employees() });
      queryClient.invalidateQueries({ queryKey: queryKeys.teams() });
      toast.success("Team updated");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return {
    saveSalary,
    saveEmployee,
    toggleRole,
    addTeam,
    updateTeamDepartment,
    setTeamLead,
    assignTeam,
  };
}
