import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (rel: string) =>
  readFileSync(
    join((import.meta as ImportMeta & { dir: string }).dir, "../..", rel),
    "utf8",
  );
const route = read("src/routes/_authenticated/requests.tsx");
const history = read("src/components/RequestHistory.tsx");

describe("My requests page (DAY-28 to DAY-31)", () => {
  it("offers cancellation of approved future leave through a confirm dialog", () => {
    expect(route).toContain("Request cancellation");
    expect(route).toContain('from "@/components/ConfirmDialog"');
    expect(route).toContain("An approver will decide");
    expect(route).toContain("cancellation_requested_at");
  });
  it("gives row buttons a name that includes the dates, and drops the pulse", () => {
    expect(route).toContain("View history for leave on ${range}");
    expect(route).toContain("Withdraw leave request for ${range}");
    expect(route).not.toContain("animate-pulse");
  });
  it("names the dates in the undo toast and uses friendly errors", () => {
    expect(route).toContain("Undo within 5 seconds");
    expect(route).toContain("toastError(");
    expect(route).not.toContain("err.message");
  });
  it("shows a chip plus one plain line, not the raw status", () => {
    expect(route).toContain("statusLine(");
    expect(route).not.toContain("Workflow Step");
    expect(route).not.toContain("request.status}");
  });
  it("keeps the pending-withdrawal store and uses tokens and readable dates", () => {
    expect(route).toContain("pendingWithdrawalStore.list()");
    expect(route).not.toMatch(/amber|text-\[11px\]/);
    expect(route).toContain("formatDayShortIst");
  });
  it("history says Step, not stage", () => {
    expect(history).toContain("Step ${e.stage_order}");
  });
});
