import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(p, "utf8");

test("PAY-31 balances preview header is sticky and not trapped in a nested scroller", () => {
  const s = read("src/features/balances-import/PreviewTable.tsx");
  expect(s).toContain("sticky top-0");
  expect(s).not.toContain("<Table>");
});

test("PAY-32 empty values use an em dash with screen-reader text", () => {
  const s = read("src/features/pilot-reconciliation/ReconciliationResults.tsx");
  expect(s).not.toContain('"-"');
  expect(s).toContain("No value");
  expect(s).toContain("—");
});

test("PAY-30 hr-reports description matches the tabs", () => {
  const s = read("src/routes/_authenticated/hr-reports.tsx");
  expect(s).toContain("with CSV export");
});
