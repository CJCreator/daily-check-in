import type { VisibleStatus } from "@/lib/approval";
import type { AttendanceCode, AttendanceEntry } from "@/lib/attendance";

import type { Cell } from "./types";

const EMPTY_HALF = "–";

/** Each day's rows as cells, first half before second half. */
export function cellsByDate(
  entries: readonly AttendanceEntry[],
): Map<string, Cell[]> {
  const byDate = new Map<string, Cell[]>();
  for (const e of entries) {
    const cells = byDate.get(e.date) ?? [];
    cells.push({
      codeId: e.code_id,
      slot: e.slot ?? "full_day",
      state: (e.approval_state ?? "approved") as VisibleStatus,
      leaveRequestId: e.leave_request_id ?? null,
      createdBy: e.created_by ?? null,
    });
    byDate.set(e.date, cells);
  }
  const rank = (cell: Cell) => (cell.slot === "second_half" ? 1 : 0);
  for (const cells of byDate.values()) {
    cells.sort((a, b) => rank(a) - rank(b));
  }
  return byDate;
}

/**
 * Short text for one day: "P" for a full day, "P/CL" for two halves (first, second), and
 * "CL/–" or "–/CL" when only one half is marked. `withState` adds "(applied)" etc. beside a row
 * that is not approved (exports).
 */
export function dayText(
  cells: readonly Cell[] | undefined,
  codeById: Map<string, AttendanceCode>,
  withState = false,
): string {
  if (!cells?.length) return "";
  const text = (cell: Cell) => {
    const short = codeById.get(cell.codeId)?.short_code ?? "";
    return withState && cell.state !== "approved"
      ? `${short} (${cell.state})`
      : short;
  };
  const full = cells.find((c) => c.slot === "full_day");
  if (full) return text(full);
  const first = cells.find((c) => c.slot === "first_half");
  const second = cells.find((c) => c.slot === "second_half");
  return `${first ? text(first) : EMPTY_HALF}/${second ? text(second) : EMPTY_HALF}`;
}

/**
 * Plain-language label for one day, for titles and screen readers: the code's label for a
 * full day, or "First half: X. Second half: Y." Empty when nothing is marked.
 */
export function dayLabel(
  cells: readonly Cell[] | undefined,
  codeById: Map<string, AttendanceCode>,
): string {
  if (!cells?.length) return "";
  const label = (cell: Cell | undefined) =>
    (cell && codeById.get(cell.codeId)?.label) || "Not marked";
  const full = cells.find((c) => c.slot === "full_day");
  if (full) return label(full);
  const first = cells.find((c) => c.slot === "first_half");
  const second = cells.find((c) => c.slot === "second_half");
  return `First half: ${label(first)}. Second half: ${label(second)}.`;
}

/**
 * The state a day shows: the first row that is not approved (for example "applied"), otherwise
 * "approved".
 */
export function dayState(cells: readonly Cell[]): Cell["state"] {
  return cells.find((c) => c.state !== "approved")?.state ?? "approved";
}
