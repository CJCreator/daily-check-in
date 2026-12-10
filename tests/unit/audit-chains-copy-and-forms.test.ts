import { describe, expect, it } from "bun:test";
import fs from "node:fs";
import path from "node:path";

const read = (p: string) =>
  fs.readFileSync(path.resolve(process.cwd(), p), "utf8");

describe("audit chains: approval steps screen", () => {
  const chains = read("src/routes/_authenticated/chains.tsx");
  const panel = read("src/components/StagePanel.tsx");

  it("uses 'Approval steps' wording and no chain/route/stage copy", () => {
    expect(chains).toContain('title="Approval steps"');
    expect(chains).not.toContain("Approval Chains");
    expect(chains).not.toContain("Default org route active");
    expect(chains).not.toContain("Add stage");
  });

  it("intro agrees with the dialog: last step signs off, Manager or HR", () => {
    expect(chains).not.toContain("A team lead's approval signs a");
    expect(chains).toContain("last step signs the request off");
  });

  it("shows a warning 'No approver set' for an empty default", () => {
    expect(chains).toContain('label="No approver set"');
  });

  it("labels every field and renumbers steps on remove", () => {
    expect(chains).toContain("htmlFor={`step-${i}-approver`}");
    expect(chains).toContain("htmlFor={`step-${i}-timeout`}");
    expect(chains).not.toContain("<select");
    expect(chains).toContain("stage_order: idx + 1");
  });

  it("removal uses ConfirmDialog with an impact preview", () => {
    expect(chains).toContain("<ConfirmDialog");
    expect(chains).toContain("remove.mutateAsync");
    expect(chains).toContain("removeImpact");
  });

  it("uses semantic tokens and text-xs", () => {
    expect(chains).not.toMatch(/amber|text-\[11px\]/);
  });

  it("StagePanel empty state links to approval steps for HR", () => {
    expect(panel).toContain("No approver set yet");
    expect(panel).toContain('to="/chains"');
    expect(panel).not.toContain("approval chain");
  });
});
