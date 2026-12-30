import type { Role } from "@/lib/roles";
import { dbError } from "@/lib/user-message";

type Db = any;

export type OverrideCell = {
  employeeId: string;
  date: string;
  codeId: string | null;
  metadata: Record<string, unknown>;
};

export type OverrideResult = {
  changed: { employeeId: string; date: string; withdrawnRequests: number }[];
  balances: { employeeId: string; codeId: string; year: number }[];
};

type RpcError = { code?: string | null; message?: string | null };

/** True when the database has no apply_attendance_overrides function (migration 0154 not applied). */
function isMissingFunction(error: RpcError): boolean {
  if (error.code === "PGRST202") return true;
  const message = error.message ?? "";
  return (
    message.includes("apply_attendance_overrides") &&
    /could not find|does not exist|unknown function/i.test(message)
  );
}

/**
 * Applies a set of attendance overrides in one database transaction (migration
 * 0154): withdraws requests, writes entries, moves balances and writes audit rows,
 * or changes nothing. Returns null when the function is not in the database yet,
 * so the caller can use its older path.
 *
 * The caller has already checked permissions, dates, codes and payroll locks.
 */
export async function applyAttendanceOverrides(
  db: Db,
  input: {
    actorUserId: string;
    actorEmployeeId: string;
    actorRole: Role;
    comment: string;
    auditAction:
      "override_attendance_entry" | "batch_override_attendance_entries";
    cells: OverrideCell[];
  },
): Promise<OverrideResult | null> {
  // Nothing to change (the database function refuses an empty list).
  if (input.cells.length === 0) return { changed: [], balances: [] };

  // One cell per employee and date; the last one wins.
  const byKey = new Map<string, OverrideCell>();
  for (const cell of input.cells) {
    byKey.set(`${cell.employeeId}|${cell.date}`, cell);
  }
  const cells = Array.from(byKey.values()).map((cell) => ({
    employee_id: cell.employeeId,
    date: cell.date,
    code_id: cell.codeId,
    metadata: cell.metadata,
  }));

  const { data, error } = await db.rpc("apply_attendance_overrides", {
    p_actor_user_id: input.actorUserId,
    p_actor_employee_id: input.actorEmployeeId,
    p_actor_role: input.actorRole,
    p_comment: input.comment,
    p_audit_action: input.auditAction,
    p_cells: cells,
  });
  if (error) {
    if (isMissingFunction(error)) return null;
    throw dbError(error, "Could not save the attendance change.");
  }

  const result = (data ?? {}) as {
    changed?: {
      employee_id: string;
      date: string;
      withdrawn_requests: number;
    }[];
    balances?: { employee_id: string; code_id: string; year: number }[];
  };
  return {
    changed: (result.changed ?? []).map((row) => ({
      employeeId: row.employee_id,
      date: row.date,
      withdrawnRequests: Number(row.withdrawn_requests),
    })),
    balances: (result.balances ?? []).map((row) => ({
      employeeId: row.employee_id,
      codeId: row.code_id,
      year: Number(row.year),
    })),
  };
}

/**
 * Creates any leave balance row the database function needs and does not find
 * (for example a code's first use this year). Creating it here keeps the
 * carry-forward and rehire rules that getOrInitializeLeaveBalance applies.
 */
export async function ensureOverrideBalanceRows(
  db: Db,
  needs: { employeeId: string; codeId: string; year: number }[],
): Promise<void> {
  if (needs.length === 0) return;
  const employeeIds = Array.from(new Set(needs.map((n) => n.employeeId)));
  const { data, error } = await db
    .from("leave_balances")
    .select("employee_id, code_id, year")
    .in("employee_id", employeeIds);
  if (error) throw dbError(error, "Could not load leave balances.");

  const have = new Set(
    (data ?? []).map(
      (r: { employee_id: string; code_id: string; year: number }) =>
        `${r.employee_id}|${r.code_id}|${r.year}`,
    ),
  );
  const { getOrInitializeLeaveBalance } =
    await import("@/lib/leave-balance.server");
  for (const need of needs) {
    const key = `${need.employeeId}|${need.codeId}|${need.year}`;
    if (have.has(key)) continue;
    have.add(key);
    await getOrInitializeLeaveBalance(
      db,
      need.employeeId,
      need.year,
      need.codeId,
    );
  }
}
