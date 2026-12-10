/**
 * EMP-04, EMP-25, EMP-26, C-04, C-05: the settlement dialogs. Source-text checks, in the house style.
 */
import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";

import { formatMoney } from "@/features/offboarding/format";

const read = (rel: string) =>
  fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");

const files = {
  impact: read("src/features/offboarding/ImpactDialog.tsx"),
  settlement: read("src/features/offboarding/SettlementDialog.tsx"),
  clearance: read("src/features/offboarding/ClearanceDialog.tsx"),
  hook: read("src/features/offboarding/useOffboarding.ts"),
};

describe("ImpactDialog follows the step (EMP-04)", () => {
  const impact = files.impact;

  it("decides the step from the preparer, like the server", () => {
    expect(impact).toContain(
      "const isConfirm = Boolean(activeCalculation?.prepared_by_user_id);",
    );
  });

  it("only the real lock is destructive and says it can't be undone", () => {
    expect(impact).toContain('variant={isConfirm ? "destructive" : "default"}');
    expect(impact).toContain("This can't be undone.");
    expect(impact).not.toContain("Permanent &amp; Irreversible");
    expect(impact).not.toContain("bg-emerald");
  });

  it("the prepare step says nothing is locked yet", () => {
    expect(impact).toContain("Nothing is locked yet");
    expect(impact).toContain("can still be changed until a different HR");
  });

  it("uses the alumni window from F&F settings, not a fixed 90 days", () => {
    expect(impact).not.toContain("90-day");
    expect(impact).toContain("alumniPortalDays");
    expect(files.hook).toContain("fnfSettings?.alumni_portal_days");
    expect(impact).toContain("former employee");
  });

  it("shows the last working day as a readable date", () => {
    expect(impact).toContain(
      "formatIstDay(activeCalculation.last_working_day)",
    );
  });
});

describe("design-system rules in the money dialogs (EMP-26, C-04, C-05)", () => {
  for (const [name, src] of Object.entries(files)) {
    it(`${name}: no 11px text, raw palette colours or shrunk controls`, () => {
      expect(src).not.toContain("text-[11px]");
      expect(src).not.toMatch(
        /\b(?:text|bg|border)-(?:red|rose|amber|yellow|orange|emerald|green|sky|blue)-\d/,
      );
      expect(src).not.toMatch(/className="[^"]*\bh-[678]\b/);
    });
  }

  it("the native exit-cause select keeps a 44px phone target", () => {
    expect(files.settlement).toContain("h-9 max-md:h-11");
  });
});

describe("error toasts use friendly messages (EMP-25)", () => {
  it("useOffboarding never toasts a raw error message", () => {
    expect(files.hook).not.toContain("toast.error(");
    expect(files.hook).not.toMatch(/\(e as Error\)\.message\)/);
    expect(files.hook).toContain("toastError(e,");
  });

  it("the Admin fallback still reads the raw refusal text", () => {
    expect(files.hook).toContain("/Only HR can prepare/i.test(");
  });
});

describe("formatMoney uses the shared INR formatter", () => {
  it("shows paise only when there are any, with Indian grouping (owner's choice)", () => {
    expect(formatMoney(123456.5)).toBe("₹1,23,456.50");
    expect(formatMoney(25000)).toBe("₹25,000");
    expect(formatMoney(0)).toBe("₹0");
    expect(formatMoney(null)).toBe("—");
  });
});
