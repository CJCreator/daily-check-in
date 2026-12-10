import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(p, "utf8");
const table = read("src/features/audit-log/AuditLogTable.tsx");
const bar = read("src/features/audit-log/AuditFiltersBar.tsx");
const live = read("src/features/go-live/GoLiveScreen.tsx");
const routes = ["audit-log", "go-live"].map((n) =>
  read(`src/routes/_authenticated/${n}.tsx`),
);

describe("audit log and go-live UX", () => {
  test("routes show a skeleton and AccessDenied", () => {
    for (const r of routes) {
      expect(r).toContain("<AccessDenied");
      expect(r).toContain("<LoadingState");
      expect(r).not.toContain("isPending ? null");
    }
  });
  test("no 11px text", () => {
    expect(table).not.toContain("text-[11px]");
  });
  test("details links carry row context", () => {
    expect(table).toContain("details for ${humanizeAction(row.action)}");
  });
  test("export scope is stated and spinner used", () => {
    expect(bar).toContain("Exports the current filters");
    expect(bar).toContain("loading={exporting}");
  });
  test("go-live: no jargon, no re-announce, spinner, next steps", () => {
    expect(live).not.toContain("cutover");
    expect(live).not.toContain('role="status"');
    expect(live).toContain("loading={query.isFetching}");
    expect(live).toContain("Next step");
  });
});
