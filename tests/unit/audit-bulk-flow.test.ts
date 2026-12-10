import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(p, "utf8");
const flow = read("src/components/BulkUploadFlow.tsx");
const upload = read("src/routes/_authenticated/employees_.bulk-upload.tsx");
const salaries = read("src/routes/_authenticated/employees_.bulk-salaries.tsx");
const salaryFns = read("src/lib/bulk-salaries.functions.ts");
const onboardFns = read("src/lib/bulk-onboarding.functions.ts");

describe("EMP-08 failed rows", () => {
  test("failed rows are tracked, shown inline and left out of the count", () => {
    expect(flow).toContain("setFailed");
    expect(flow).toContain('label="Failed"');
    expect(flow).toContain("!failed.has(r.row_number)");
    expect(flow).toContain('role="alert"');
  });
  test("editing a failed row clears its failed mark", () => {
    expect(flow).toMatch(/function patch[\s\S]*next\.delete\(rowNumber\)/);
  });
});

describe("EMP-09 grid accessibility", () => {
  test("inputs are labelled and linked to their error", () => {
    expect(flow).toContain(
      "aria-label={`${column.label}, row ${row.row_number}`}",
    );
    expect(flow).toContain("aria-invalid");
    expect(flow).toContain("aria-describedby={error ? errorId : undefined}");
    expect(flow).toContain('scope="col"');
    expect(flow).not.toContain("text-[11px]");
  });
});

describe("EMP-10 bulk salary safety", () => {
  test("validation returns the current salary and commit audits old and new", () => {
    expect(salaryFns).toContain("currentSalary");
    expect(salaryFns).toContain("oldSalary");
    expect(salaryFns).toContain("newSalary");
    expect(salaryFns).toContain("changes: created.map");
  });
  test("grid shows current to new and a confirm step runs first", () => {
    expect(salaries).toContain("renderChange");
    expect(salaries).toContain("confirmCommit");
    expect(salaries).toContain("Total monthly change");
    expect(flow).toContain("<ConfirmDialog");
  });
});

describe("EMP-17, EMP-22, EMP-25 bulk parts", () => {
  test("both pages show an access-denied panel with a way back", () => {
    for (const src of [upload, salaries]) {
      expect(src).toContain("<AccessDenied");
      expect(src).toContain('homeTo="/employees"');
    }
  });
  test("counts use plural and no raw error messages reach users", () => {
    expect(upload).toContain('plural(justAdded.length, "account")');
    expect(flow).not.toContain("${n} accounts created");
    expect(flow).not.toContain("(e as Error).message");
    expect(upload).not.toContain("message?: string");
    expect(salaryFns).not.toContain("updateError.message");
    expect(onboardFns).not.toContain("(e as Error).message");
  });
  test("invite wording says what was sent", () => {
    expect(upload).toContain("already sent to each");
    expect(upload).toContain("Send set-up email again");
  });
});
