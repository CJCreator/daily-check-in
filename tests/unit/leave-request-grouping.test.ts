import { describe, it, expect } from "bun:test";
import {
  formatDateRange,
  groupLeaveRequests,
  type GroupableRequest,
} from "@/lib/attendance";

const row = (
  id: string,
  date: string,
  over: Partial<GroupableRequest> = {},
): GroupableRequest => ({
  id,
  employee_id: "e1",
  code_id: "casual",
  date,
  status: "pending",
  chain_id: "c1",
  note: null,
  created_at: "2026-10-20T10:00:00.000Z",
  ...over,
});

describe("groupLeaveRequests", () => {
  it("collapses a multi-day application into one group with a range", () => {
    const groups = groupLeaveRequests([
      row("a", "2026-10-26"),
      row("b", "2026-10-27"),
      row("c", "2026-10-28"),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.startDate).toBe("2026-10-26");
    expect(groups[0]!.endDate).toBe("2026-10-28");
    expect(groups[0]!.days).toBe(3);
    expect(groups[0]!.ids).toEqual(["a", "b", "c"]);
  });

  it("keeps a weekend gap inside one application", () => {
    const groups = groupLeaveRequests([
      row("fri", "2026-10-23"),
      row("mon", "2026-10-26"),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.days).toBe(2);
  });

  it("does not merge different codes, statuses or applications", () => {
    const groups = groupLeaveRequests([
      row("a", "2026-10-26"),
      row("b", "2026-10-27", { code_id: "sick" }),
      row("c", "2026-10-28", { status: "approved" }),
      row("d", "2026-10-29", { created_at: "2026-10-21T10:00:00.000Z" }),
    ]);
    expect(groups).toHaveLength(4);
  });

  it("does not merge days that are far apart", () => {
    const groups = groupLeaveRequests([
      row("a", "2026-10-01"),
      row("b", "2026-10-20"),
    ]);
    expect(groups).toHaveLength(2);
  });

  it("returns groups newest first and never mixes employees", () => {
    const groups = groupLeaveRequests([
      row("old", "2026-09-01"),
      row("new1", "2026-10-26"),
      row("new2", "2026-10-27"),
      row("other", "2026-10-26", { employee_id: "e2" }),
    ]);
    expect(groups.map((g) => g.key)).toEqual(["new1", "other", "old"]);
  });

  it("formats a range", () => {
    expect(formatDateRange("2026-10-26", "2026-10-26")).toBe("2026-10-26");
    expect(formatDateRange("2026-10-26", "2026-10-28")).toBe(
      "2026-10-26 to 2026-10-28",
    );
  });
});
