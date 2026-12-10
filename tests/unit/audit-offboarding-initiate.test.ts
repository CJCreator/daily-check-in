import { describe, expect, it } from "bun:test";
import fs from "node:fs";
import path from "node:path";

import {
  lastWorkingDayError,
  normalizeInitiateOffboardingInput,
} from "../../src/lib/fnf.functions";

const root = path.resolve(__dirname, "../..");
const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8");

describe("offboarding start: dates", () => {
  it("refuses a last working day before the resignation date", () => {
    expect(lastWorkingDayError("2026-12-10", "2026-12-09")).toMatch(
      /can't be before/,
    );
    expect(lastWorkingDayError("2026-12-10", "2026-12-10")).toBeNull();
    expect(lastWorkingDayError("2026-12-10", "2027-02-08")).toBeNull();
    expect(lastWorkingDayError("", "2026-12-09")).toBeNull();
  });

  it("the server validator enforces the same rule", () => {
    expect(() =>
      normalizeInitiateOffboardingInput({
        employee_id: "e1",
        resignation_date: "2026-12-10",
        last_working_day: "2026-12-01",
      }),
    ).toThrow("Last working day can't be before the resignation date.");
    expect(
      normalizeInitiateOffboardingInput({
        employee_id: "e1",
        resignation_date: "2026-12-10",
        last_working_day: "2026-12-10",
      }).last_working_day,
    ).toBe("2026-12-10");
  });
});

describe("offboarding start: dialog and page source", () => {
  const dialog = read("src/features/offboarding/InitiateOffboardingDialog.tsx");
  const hook = read("src/features/offboarding/useOffboarding.ts");
  const route = read("src/routes/_authenticated/employees_.offboarding.tsx");

  it("the employee label points at a real input id", () => {
    expect(dialog).toContain('htmlFor="init-emp-search"');
    expect(dialog).toContain('id="init-emp-search"');
    expect(dialog).not.toContain('htmlFor="init-emp"');
  });

  it("says when the list is capped and who is already in notice", () => {
    expect(dialog).toContain("Refine your search");
    expect(dialog).toContain("Already in notice");
    expect(dialog).toContain("initiate-reinitiate-warning");
  });

  it("shows the date error inline and blocks the button", () => {
    expect(dialog).toContain("FieldError");
    expect(dialog).toContain("aria-invalid");
    expect(dialog).toContain("initiateDateError");
  });

  it("resets the draft on close and success", () => {
    expect(hook).toContain("setInitDraft(blankInitDraft())");
    expect(hook).toMatch(
      /onSuccess: \(\) => \{\s+refresh\(\);\s+setInitiateModalOpen\(false\)/,
    );
  });

  it("the page accepts ?employeeId= and preselects that person", () => {
    expect(route).toContain("validateSearch");
    expect(route).toContain("employeeId");
    expect(hook).toContain("preselectEmployeeId");
  });

  it("uses no raw palette colours or 11px text", () => {
    for (const f of [
      "src/features/offboarding/OffboardingPipeline.tsx",
      "src/features/offboarding/OffboardingMetrics.tsx",
      "src/features/offboarding/InitiateOffboardingDialog.tsx",
      "src/routes/_authenticated/employees_.offboarding.tsx",
    ]) {
      const src = read(f);
      expect(src).not.toMatch(
        /(amber|rose|sky|purple|emerald|red|green|blue|yellow|orange)-\d{2,3}/,
      );
      expect(src).not.toContain("text-[11px]");
    }
  });

  it("pipeline icon button is labelled and dates use the shared helper", () => {
    const pipe = read("src/features/offboarding/OffboardingPipeline.tsx");
    expect(pipe).toContain("aria-label={`Download separation pack");
    expect(pipe).toContain('aria-label="Search departing employees"');
    expect(pipe).toContain("formatDayShortIst(e.resignation_date)");
  });
});
