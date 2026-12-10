import { describe, expect, it } from "bun:test";
import fs from "node:fs";
import path from "node:path";

const read = (p: string) =>
  fs.readFileSync(path.resolve(process.cwd(), p), "utf8");

describe("audit settings fixes", () => {
  const codes = read("src/routes/_authenticated/codes.tsx");
  const org = read("src/routes/_authenticated/settings_.organization.tsx");
  it("ADM-01 deleting a code asks first and names approval steps", () => {
    expect(codes).toContain("<ConfirmDialog");
    expect(codes).toContain("approval steps");
    expect(codes).not.toContain("remove.mutate(code)");
  });
  it("ADM-15 gates the access message on loaded user", () => {
    expect(codes).toContain("meLoading");
    expect(org).toContain("meLoading");
  });
  it("ADM-16 org page warns on unsaved changes", () => {
    expect(org).toContain("useUnsavedChangesWarning(anyDirty)");
  });
  it("ADM-17 no compliance claim", () => {
    expect(org).not.toContain("Compliant with");
    expect(org).toContain("Supports PF, ESI and PT calculations");
  });
  it("ADM-20 disabled reasons are visible", () => {
    expect(read("src/features/settings/TabSaveBar.tsx")).toContain(
      "No changes to save",
    );
    expect(codes).toContain("In use. Archive instead.");
    expect(read("src/routes/_authenticated/locations.tsx")).toContain(
      "Move the active employees to another location",
    );
  });
});
