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
  listAccessPeople,
  listGrantHistory,
  listManagerTeams,
  setManagerTeam,
} from "@/lib/access.functions";
import type { Role } from "@/lib/roles";

import { buildMatrix, type MatrixRow } from "./matrix";

export const accessContextQuery = queryOptions({
  queryKey: ["access", "context"],
  queryFn: () => getAccessContext(),
});

export const permissionMatrixQuery = queryOptions({
  queryKey: ["access", "matrix"],
  queryFn: async (): Promise<MatrixRow[]> => {
    const [catalogue, grants] = await Promise.all([
      supabase.from("permissions").select("key, description"),
      supabase
        .from("role_permissions")
        .select("role_key, permission_key, scope"),
    ]);
    if (catalogue.error) throw new Error(catalogue.error.message);
    if (grants.error) throw new Error(grants.error.message);
    return buildMatrix(catalogue.data ?? [], grants.data ?? []);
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

const fail = (e: unknown) =>
  toast.error(e instanceof Error ? e.message : "That did not work.");

export type RoleChange = {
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
    onError: fail,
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
