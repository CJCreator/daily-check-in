import { holdsAtLeast, type RoleKey } from "@/lib/permissions";
import type { TodayPersonStatus } from "@/lib/today-roster";

const KIND_RANK: Record<TodayPersonStatus["kind"], number> = {
  unmarked: 0,
  marked: 1,
  holiday: 2,
  week_off: 2,
};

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

/** Only unmarked AND selected people in roster order (drops anyone marked since selection). */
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

/** Chunks stay under the server's batch cell limit. */
export function chunkForBatch<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size)
    out.push(items.slice(i, i + size));
  return out;
}

export const approvalRequestSearch = (id: string) => ({ request: id });

export function canSeeTeamBlock(roles: readonly RoleKey[]): boolean {
  return (
    holdsAtLeast(roles, "request.approve", "team") ||
    holdsAtLeast(roles, "attendance.correct", "team")
  );
}
