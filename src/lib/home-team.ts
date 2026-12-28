import { holdsAtLeast, type RoleKey } from "@/lib/permissions";
import type { TodayPersonStatus } from "@/lib/today-roster";

/** Sort key for the Team roster: people who still need a mark come first. */
const KIND_RANK: Record<TodayPersonStatus["kind"], number> = {
  unmarked: 0,
  marked: 1,
  holiday: 2,
  week_off: 2,
};

/** One roster: unmarked people first, then marked, then week-off/holiday; each group by name. */
export function orderRoster(
  statuses: readonly TodayPersonStatus[],
): TodayPersonStatus[] {
  return [...statuses].sort(
    (a, b) =>
      KIND_RANK[a.kind] - KIND_RANK[b.kind] ||
      a.employee.name.localeCompare(b.employee.name),
  );
}

export interface BulkMarkPerson {
  id: string;
  name: string;
}

interface BulkMarkPlan {
  entries: { employeeId: string; date: string; codeId: string }[];
  people: BulkMarkPerson[];
}

/**
 * The people a bulk mark will touch: only those still unmarked AND selected, in roster order. Anyone
 * who got marked in the meantime is dropped so the confirmation never lists a stale person.
 */
export function buildBulkMarkPlan(
  unmarked: readonly BulkMarkPerson[],
  selectedIds: ReadonlySet<string>,
  date: string,
  codeId: string | null | undefined,
): BulkMarkPlan {
  if (!codeId) return { entries: [], people: [] };
  const people = unmarked.filter((p) => selectedIds.has(p.id));
  return {
    people,
    entries: people.map((p) => ({ employeeId: p.id, date, codeId })),
  };
}

/** Splits items into consecutive chunks of at most `size`, so each batch call stays under the server's cell limit. */
export function chunkForBatch<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size)
    out.push(items.slice(i, i + size));
  return out;
}

/** Deep link to one request on the approvals page. */
export const approvalRequestSearch = (id: string) => ({ request: id });

/** Permission-based: anyone who can approve requests or correct attendance for at least a team. */
export function canSeeTeamBlock(roles: readonly RoleKey[]): boolean {
  return (
    holdsAtLeast(roles, "request.approve", "team") ||
    holdsAtLeast(roles, "attendance.correct", "team")
  );
}
