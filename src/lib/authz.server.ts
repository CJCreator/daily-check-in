/**
 * Server-side permission gate. The database decides: `public.can(perm, employee)` (migration 0068)
 * answers from the caller's active roles, their scope and the target's relationship, so the server
 * and the database cannot disagree about who may do what.
 */
import type { PermissionKey } from "@/lib/permissions";

/** The part of the Supabase client this gate needs. Pass the caller's own (user-scoped) client. */
export type RpcCaller = {
  rpc: (
    fn: "can",
    args: { _perm: string; _employee: string | null },
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
};

/**
 * Throws `message` unless the caller holds `perm`. With no `employeeId` it answers "does the caller
 * hold this at any scope", which is the right question for company-wide actions.
 */
export async function requirePermission(
  supabase: RpcCaller,
  perm: PermissionKey,
  message: string,
  employeeId: string | null = null,
): Promise<void> {
  const { data, error } = await supabase.rpc("can", {
    _perm: perm,
    _employee: employeeId,
  });
  if (error) throw new Error(error.message);
  if (data !== true) throw new Error(message);
}
