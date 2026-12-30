import { describe, expect, it } from "bun:test";

import * as actions from "@/features/approvals/hooks/useApprovalsActions";
import { formatDayShortIst } from "@/lib/format";

type Summary = (
  result: {
    total: number;
    succeeded: string[];
    failed: { id: string; reason: string }[];
  },
  requests: { id: string; employee_id: string; date: string }[],
  nameById: Map<string, string>,
) => { title: string; lines: string[]; failedIds: string[] };

const describeBatchFailures = (
  actions as unknown as { describeBatchFailures: Summary }
).describeBatchFailures;

const requests = [
  { id: "r1", employee_id: "e1", date: "2026-10-05" },
  { id: "r2", employee_id: "e2", date: "2026-10-06" },
  { id: "r3", employee_id: "e3", date: "2026-10-07" },
];
const names = new Map([
  ["e2", "Ravi"],
  ["e3", "Meena"],
]);

describe("bulk approve failures (item 59)", () => {
  it("names each failed person, the day and the reason", () => {
    const summary = describeBatchFailures(
      {
        total: 3,
        succeeded: ["r1"],
        failed: [
          {
            id: "r2",
            reason: "You cannot approve or reject your own request.",
          },
          { id: "r3", reason: "This request is already resolved." },
        ],
      },
      requests,
      names,
    );
    expect(summary.title).toBe("Approved 1 of 3. 2 could not be approved.");
    expect(summary.lines).toEqual([
      `Ravi (${formatDayShortIst("2026-10-06")}): You cannot approve or reject your own request.`,
      `Meena (${formatDayShortIst("2026-10-07")}): This request is already resolved.`,
    ]);
    expect(summary.failedIds).toEqual(["r2", "r3"]);
  });

  it("still lists a failure whose request is no longer on screen, without raw database text", () => {
    const summary = describeBatchFailures(
      {
        total: 1,
        succeeded: [],
        failed: [{ id: "gone", reason: "deadlock detected" }],
      },
      requests,
      names,
    );
    expect(summary.title).toBe("None of the 1 request could be approved.");
    expect(summary.lines).toEqual(["One request: Could not approve it."]);
  });
});
