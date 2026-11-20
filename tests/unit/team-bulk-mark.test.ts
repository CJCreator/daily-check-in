import { describe, expect, it } from "bun:test";

import {
  BULK_MARK_ACTIONS,
  MAX_BULK_MARK_ACTIONS,
  buildBulkMarkSummary,
  bulkSelectionState,
  defaultBulkCodeId,
  emptyBulkSelection,
  pruneBulkSelection,
  setAllBulkSelection,
  toggleBulkSelection,
} from "@/components/home/team-bulk-mark";
import { buildBulkMarkPlan } from "@/lib/home-team";

const unmarked = [
  { id: "a", name: "Amy" },
  { id: "b", name: "Bob" },
  { id: "c", name: "Cat" },
];
const ids = unmarked.map((u) => u.id);
const codes = [
  { id: "p", short_code: "P", label: "Present" },
  { id: "wfh", short_code: "WFH", label: "Work from home" },
  { id: "old", short_code: "X", label: "Retired", archived: true },
];

describe("default selection (REQ-029)", () => {
  it("selects nobody on load", () => {
    expect(emptyBulkSelection().size).toBe(0);
    expect(bulkSelectionState(emptyBulkSelection(), ids)).toBe("none");
  });
  it("plans and summarises nothing until someone is selected", () => {
    const plan = buildBulkMarkPlan(unmarked, emptyBulkSelection(), "d", "p");
    expect(plan.entries).toEqual([]);
    const summary = buildBulkMarkSummary({
      unmarked,
      selected: emptyBulkSelection(),
      codes,
      codeId: "p",
      date: "2026-10-31",
    });
    expect(summary.count).toBe(0);
    expect(summary.ready).toBe(false);
  });
});

describe("selection changes", () => {
  it("toggles one person without mutating the previous set", () => {
    const start = emptyBulkSelection();
    const on = toggleBulkSelection(start, "a");
    expect([...on]).toEqual(["a"]);
    expect(start.size).toBe(0);
    expect(toggleBulkSelection(on, "a").size).toBe(0);
  });
  it("select all / clear all only touches the given ids", () => {
    const all = setAllBulkSelection(new Set(["zzz"]), ids, true);
    expect(bulkSelectionState(all, ids)).toBe("all");
    expect(all.has("zzz")).toBe(true);
    const none = setAllBulkSelection(all, ids, false);
    expect(bulkSelectionState(none, ids)).toBe("none");
    expect(none.has("zzz")).toBe(true);
  });
  it("reports a partial selection as 'some'", () => {
    expect(bulkSelectionState(new Set(["a"]), ids)).toBe("some");
    expect(bulkSelectionState(new Set(["a"]), [])).toBe("none");
  });
  it("prunes ticks for people who are no longer unmarked", () => {
    const pruned = pruneBulkSelection(new Set(["a", "b"]), ["b", "c"]);
    expect([...pruned]).toEqual(["b"]);
  });
});

describe("default code", () => {
  it("prefers Present, then the first active code, never an archived one", () => {
    expect(defaultBulkCodeId(codes)).toBe("p");
    expect(defaultBulkCodeId([codes[2]!, codes[1]!])).toBe("wfh");
    expect(defaultBulkCodeId([codes[2]!])).toBe("");
  });
});

describe("confirmation summary (REQ-010 AC-5)", () => {
  it("lists each selected person with the chosen code, in roster order", () => {
    const summary = buildBulkMarkSummary({
      unmarked,
      selected: new Set(["c", "a", "gone"]),
      codes,
      codeId: "wfh",
      date: "2026-10-31",
    });
    expect(summary.rows).toEqual([
      { id: "a", name: "Amy", code: "WFH" },
      { id: "c", name: "Cat", code: "WFH" },
    ]);
    expect(summary.count).toBe(2);
    expect(summary.code?.id).toBe("wfh");
    expect(summary.title).toBe("Mark 2 people as WFH?");
    expect(summary.description).toContain("Work from home (WFH)");
    expect(summary.description).toContain("2026-10-31");
    expect(summary.description).toContain(
      "Nothing is written until you confirm",
    );
    expect(summary.ready).toBe(true);
  });
  it("uses singular wording for one person", () => {
    const summary = buildBulkMarkSummary({
      unmarked,
      selected: new Set(["b"]),
      codes,
      codeId: "p",
      date: "d",
    });
    expect(summary.title).toBe("Mark 1 person as P?");
  });
  it("is not ready with an archived, unknown or missing code", () => {
    for (const codeId of ["old", "nope", null]) {
      const summary = buildBulkMarkSummary({
        unmarked,
        selected: new Set(["a"]),
        codes,
        codeId,
        date: "d",
      });
      expect(summary.ready).toBe(false);
      expect(summary.code).toBeNull();
      expect(summary.rows[0]?.code).toBe("…");
    }
  });
  it("matches the plan that will actually be written", () => {
    const selected = new Set(["a", "b"]);
    const plan = buildBulkMarkPlan(unmarked, selected, "d", "p");
    const summary = buildBulkMarkSummary({
      unmarked,
      selected,
      codes,
      codeId: "p",
      date: "d",
    });
    expect(summary.rows.map((r) => r.id)).toEqual(
      plan.entries.map((e) => e.employeeId),
    );
  });
});

describe("action budget (REQ-024 AC-6)", () => {
  it("select, review and confirm are at most three actions", () => {
    expect(BULK_MARK_ACTIONS).toEqual(["select", "review", "confirm"]);
    expect(BULK_MARK_ACTIONS.length).toBeLessThanOrEqual(MAX_BULK_MARK_ACTIONS);
    expect(MAX_BULK_MARK_ACTIONS).toBe(3);
  });
});
