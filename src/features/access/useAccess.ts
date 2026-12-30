import {
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import {
  changeEmployeeRole,
  getAccessContext,
  getPermissionGrants,
  listAccessPeople,
  listGrantHistory,
  listManagerTeams,
  setManagerTeam,
} from "@/lib/access.functions";
import { toastError } from "@/lib/friendly-error";
import type { Role } from "@/lib/roles";
import { dbError } from "@/lib/user-message";

import { buildMatrix, type MatrixRow } from "./matrix";

export const accessContextQuery = queryOptions({
  queryKey: ["access", "context"],
  queryFn: () => getAccessContext(),
});

export const permissionMatrixQuery = queryOptions({
  queryKey: ["access", "matrix"],
  queryFn: async (): Promise<MatrixRow[]> => {
    // The grant rows come from the server, which scopes them to the caller's roles.
    const [catalogue, grants] = await Promise.all([
      supabase.from("permissions").select("key, description"),
      getPermissionGrants(),
    ]);
    if (catalogue.error)
      throw dbError(catalogue.error, "Could not load permissions.");
    return buildMatrix(catalogue.data ?? [], grants);
  },
});

export const accessPeopleQuery = queryOptions({
  queryKey: ["access", "people"],
  queryFn: () => listAccessPeople(),
});

export const managerTeamsQuery = queryOptions({
  queryKey: ["access", "manager-teams"],
  queryFn: () => listManagerTeams(),
});

export const grantHistoryQuery = (page: number, employeeId: string | null) =>
  queryOptions({
    queryKey: ["access", "history", page, employeeId],
    queryFn: () => listGrantHistory({ data: { page, employeeId } }),
  });

const fail = (e: unknown) => toastError(e, "That did not work.");

type RoleChange = {
  employeeId: string;
  role: Role;
  action: "grant" | "revoke";
  reason?: string;
};

export function useChangeRole(onDone?: () => void) {
  const qc = useQueryClient();
  const change = useServerFn(changeEmployeeRole);
  return useMutation({
    mutationFn: (data: RoleChange) => change({ data }),
    onSuccess: (result, vars) => {
      toast.success(
        result.changed
          ? vars.action === "grant"
            ? "Role granted."
            : "Role revoked."
          : "No change: the person already had that setting.",
      );
      void qc.invalidateQueries({ queryKey: ["access"] });
      void qc.invalidateQueries({ queryKey: ["all-roles"] });
      onDone?.();
    },
    // No error toast here: the caller shows the error beside the action (inline or in the confirm box).
  });
}

export function useSetManagerTeam() {
  const qc = useQueryClient();
  const set = useServerFn(setManagerTeam);
  return useMutation({
    mutationFn: (data: {
      managerEmployeeId: string;
      teamId: string;
      assigned: boolean;
    }) => set({ data }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["access"] });
      void qc.invalidateQueries({ queryKey: ["teams"] });
    },
    onError: fail,
  });
}
