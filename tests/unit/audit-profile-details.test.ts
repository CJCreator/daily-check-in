import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const dialog = read("src/components/EmployeeProfileDialog.tsx");
const details = read("src/components/EmployeeProfileDetails.tsx");
const page = read("src/routes/_authenticated/profile.tsx");

describe("profile surfaces share one details component", () => {
  test("page and dialog both use EmployeeProfileDetails", () => {
    expect(page).toContain("EmployeeProfileDetails");
    expect(dialog).toContain("EmployeeProfileDetails");
  });

  test("dates go through the shared helper, not raw ISO", () => {
    expect(details).toContain("formatDateIst(data.joinDate)");
    expect(dialog).not.toContain(".slice(0, 10)");
    expect(page).not.toMatch(/value=\{data\.join_date\}/);
  });

  test("former employees are labelled plainly", () => {
    expect(details).toContain("Former employee");
    expect(page + dialog + details).not.toMatch(/Offboarded|"archived"/);
  });

  test("no 11px text", () => {
    expect(dialog + details + page).not.toContain("text-[11px]");
  });

  test("Ask HR is a real action", () => {
    expect(details).toContain("mailto:");
    expect(details).toContain("ask your HR admin");
  });
});

describe("dialog HR actions", () => {
  test("reset is confirmed, never for your own profile, and handles not-ready", () => {
    expect(dialog).toContain("resetEmployeeMfa");
    expect(dialog).toContain("<ConfirmDialog");
    expect(dialog).toContain("employee.id !== me?.employee?.id");
    expect(dialog).toContain("isFeatureNotReady");
    expect(dialog).toContain("Not switched on yet");
  });

  test("offboarding link and optional edit", () => {
    expect(dialog).toContain("/employees/offboarding");
    expect(dialog).toContain("onEdit?:");
  });

  test("errors use the friendly toast", () => {
    expect(dialog).not.toContain("e.message");
  });
});
