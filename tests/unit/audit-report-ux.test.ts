import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(p, "utf8");
const page = read("src/routes/_authenticated/report.tsx");
const legend = read("src/components/CodeLegend.tsx");
const edits = read("src/features/reports/useReportEdits.ts");

describe("report page audit fixes", () => {
  test("search is debounced and not written to the URL per keystroke", () => {
    expect(page).toContain("SEARCH_DEBOUNCE_MS");
    expect(page).toContain("onChange={(e) => setSearchText(e.target.value)}");
    expect(page).not.toContain("updateFilters({ search: e.target.value })");
  });
  test("exports show loading and report errors", () => {
    expect(page).toContain("runExport");
    expect(page).toContain("toastError(e");
    expect(page).toContain("loading={exporting");
  });
  test("mobile gets an actions menu", () => {
    expect(page).toContain('aria-label="More actions"');
    expect(page).toContain("md:hidden");
  });
  test("plain-English banner title", () => {
    expect(page).not.toContain("Attendance Matrix");
    expect(page).not.toContain("Cockpit");
  });
  test("one legend, no focusable badges", () => {
    expect(page).toContain("<CodeLegend");
    expect(page).not.toContain("StatusChip");
    expect(legend).not.toContain("tabIndex");
    expect(legend).not.toContain("text-[11px]");
  });
  test("bulk edit errors use the friendly mapper", () => {
    expect(edits).not.toContain("e.message");
    expect(edits).toContain("toastError(e");
    expect(edits).toContain('from "@/lib/friendly-error"');
  });
});
