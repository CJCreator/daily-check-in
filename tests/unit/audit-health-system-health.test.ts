import { describe, expect, it } from "bun:test";
import fs from "node:fs";
import path from "node:path";

const FILES = [
  "src/routes/_authenticated/system-health.tsx",
  "src/features/system-health/SweepsTab.tsx",
  "src/features/system-health/DbHealthTab.tsx",
  "src/components/ScheduledJobsHealth.tsx",
];
const read = (p: string) =>
  fs.readFileSync(path.resolve(process.cwd(), p), "utf8");
const all = FILES.map(read).join("\n");

describe("audit health: system health page", () => {
  it("ADM-21: uses the shared Tabs and text status, not a pulsing dot", () => {
    const page = read(FILES[0]);
    expect(page).toContain("<TabsList");
    expect(page).toContain("<TabsTrigger");
    expect(page).toContain("Needs attention");
    expect(page).not.toContain("animate-pulse");
  });

  it("ADM-22: no jargon in user-facing names", () => {
    expect(all).not.toContain("Approval Sweeps");
    expect(all).not.toContain("(RUM)");
    expect(all).not.toContain("Attendance Tracker");
    expect(all).not.toContain("Re-run Diagnostic");
    expect(read(FILES[2])).toContain("Advanced: fix script");
  });

  it("does not show page speed numbers that nothing records", () => {
    expect(read(FILES[0])).not.toContain("Page speed");
  });

  it("ADM-23: no text-[11px]", () => {
    expect(all).not.toContain("text-[11px]");
  });

  it("C-06: no raw palette colours", () => {
    expect(all).not.toMatch(
      /(emerald|amber|rose|sky|red|green|yellow|orange|blue)-\d{2,3}/,
    );
  });

  it("errors go through toastError and one-of-many groups use ToggleGroup", () => {
    expect(read(FILES[0])).toContain("toastError(");
    expect(read(FILES[0])).not.toContain("err.message");
    expect(read(FILES[2])).toContain("<ToggleGroup");
  });

  it("keeps the IST schedule and focusable log region", () => {
    expect(read(FILES[1])).toContain("06:50 AM IST Daily");
    expect(read(FILES[1])).toContain("tabIndex={0}");
    expect(read(FILES[1])).toContain('role="region"');
  });
});
