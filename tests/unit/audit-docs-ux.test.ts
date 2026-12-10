import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";

import { filterEmployees } from "../../src/features/documents/components/EmployeePicker";

const read = (p: string) => readFileSync(p, "utf8");

describe("employee picker search", () => {
  const list = [
    { id: "1", name: "Asha Rao", employee_code: "E001", active: true },
    { id: "2", name: "Vikram Shah", employee_code: null, active: false },
  ];
  it("matches name and employee ID, ignoring case", () => {
    expect(filterEmployees(list, "asha").map((e) => e.id)).toEqual(["1"]);
    expect(filterEmployees(list, "e001").map((e) => e.id)).toEqual(["1"]);
    expect(filterEmployees(list, "  ")).toHaveLength(2);
    expect(filterEmployees(list, "zzz")).toHaveLength(0);
  });
});

describe("documents, letters, assets, onboard", () => {
  it("shows a proper denied page instead of a dead-end line", () => {
    for (const f of ["documents", "letters", "assets", "onboard"]) {
      const s = read(`src/routes/_authenticated/${f}.tsx`);
      expect(s).toContain("AccessDenied");
      expect(s).not.toContain("You do not have access");
    }
  });
  it("assets page checks the assets permission", () => {
    expect(read("src/routes/_authenticated/assets.tsx")).toContain(
      '"assets.manage"',
    );
  });
  it("blocked letters can not be previewed or issued", () => {
    const s = read("src/features/letters/IssueLetterPanel.tsx");
    expect(s).toContain("blockedReason === null");
  });
  it("document dates use the shared date helper", () => {
    const s = read("src/features/documents/components/DocumentTable.tsx");
    expect(s).toContain("formatDateIst");
    expect(s).not.toContain('doc.issued_on ?? ""');
    expect(s).not.toContain('doc.expires_on ?? ""');
  });
  it("documents use a searchable picker and phone cards", () => {
    const s = read("src/routes/_authenticated/documents.tsx");
    expect(s).toContain("EmployeePicker");
    expect(s).toContain("DocumentList");
    expect(
      read("src/features/documents/components/DocumentTable.tsx"),
    ).toContain("ResponsiveList");
  });
  it("asset dialogs label every field and status change is confirmed", () => {
    const d = read("src/features/assets/AssetDialogs.tsx");
    expect(d).toContain('htmlFor="asset-category"');
    expect(d).toContain('htmlFor="asset-assignee"');
    expect(d).not.toMatch(/<Label>/);
    const r = read("src/features/assets/AssetRegister.tsx");
    expect(r).toContain("ConfirmDialog");
    expect(r).toContain("mutateAsync");
    expect(r).not.toMatch(/onValueChange=\{\(s: AssetStatus\) =>\s*actions\./);
  });
  it("has no raw colour classes, tiny text or raw error messages", () => {
    const files = [
      "src/routes/_authenticated/onboard.tsx",
      "src/features/letters/IssueLetterPanel.tsx",
      "src/features/letters/TemplateEditor.tsx",
      "src/features/assets/useAssets.ts",
      "src/features/documents/hooks/useDocuments.ts",
      "src/features/letters/useLetters.ts",
    ];
    for (const f of files) {
      const s = read(f);
      expect(s).not.toContain("text-[11px]");
      expect(s).not.toContain("e.message : ");
      expect(s).not.toMatch(/text-destructive(?!-)/);
    }
  });
});
