import { describe, expect, it } from "bun:test";

import {
  approvalRequestSearch,
  buildBulkMarkPlan,
  chunkForBatch,
  canSeeTeamBlock,
  orderRoster,
} from "@/lib/home-team";
import type { TodayPersonStatus } from "@/lib/today-roster";

const s = (name: string, kind: TodayPersonStatus["kind"]) =>
  ({
    employee: { id: name.toLowerCase(), name },
    kind,
    isOnLeave: false,
  }) as unknown as TodayPersonStatus;

describe("orderRoster", () => {
  it("puts unmarked first, then marked, then week-off/holiday, each by name", () => {
    const out = orderRoster([
      s("Zed", "marked"),
      s("Amy", "week_off"),
      s("Yan", "unmarked"),
      s("Bob", "unmarked"),
      s("Cat", "holiday"),
      s("Abe", "marked"),
    ]).map((x) => x.employee.name);
    expect(out).toEqual(["Bob", "Yan", "Abe", "Zed", "Amy", "Cat"]);
  });
  it("does not mutate its input", () => {
    const input = [s("B", "marked"), s("A", "unmarked")];
    orderRoster(input);
    expect(input[0]!.employee.name).toBe("B");
  });
});

describe("buildBulkMarkPlan", () => {
  const unmarked = [
    { id: "a", name: "Amy" },
    { id: "b", name: "Bob" },
  ];
  it("includes only selected unmarked people", () => {
    const plan = buildBulkMarkPlan(
      unmarked,
      new Set(["b", "gone"]),
      "2026-10-30",
      "p",
    );
    expect(plan.people).toEqual([{ id: "b", name: "Bob" }]);
    expect(plan.entries).toEqual([
      { employeeId: "b", date: "2026-10-30", codeId: "p" },
    ]);
  });
  it("writes nothing for the default (empty) selection", () => {
    expect(buildBulkMarkPlan(unmarked, new Set(), "2026-10-30", "p")).toEqual({
      entries: [],
      people: [],
    });
  });
  it("is empty without a code or selection", () => {
    expect(
      buildBulkMarkPlan(unmarked, new Set(["a"]), "d", null).entries,
    ).toEqual([]);
    expect(buildBulkMarkPlan(unmarked, new Set(), "d", "p").entries).toEqual(
      [],
    );
  });
});

describe("approvalRequestSearch", () => {
  it("uses the request search param", () => {
    expect(approvalRequestSearch("r1")).toEqual({ request: "r1" });
  });
});

describe("canSeeTeamBlock", () => {
  it("is permission-based: employees no, team lead and HR yes", () => {
    expect(canSeeTeamBlock(["employee"])).toBe(false);
    expect(canSeeTeamBlock(["employee", "team_lead"])).toBe(true);
    expect(canSeeTeamBlock(["employee", "hr_admin"])).toBe(true);
  });
});

describe("chunkForBatch (batch override limit is 200 cells)", () => {
  it("splits into consecutive chunks of at most the size, keeping order", () => {
    const items = Array.from({ length: 450 }, (_, i) => i);
    const chunks = chunkForBatch(items, 200);
    expect(chunks.map((c) => c.length)).toEqual([200, 200, 50]);
    expect(chunks.flat()).toEqual(items);
  });
  it("returns no chunks for an empty list and one chunk when under the size", () => {
    expect(chunkForBatch([], 200)).toEqual([]);
    expect(chunkForBatch([1, 2, 3], 200)).toEqual([[1, 2, 3]]);
  });
});
