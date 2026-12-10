import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(p, "utf8");
const row = read("src/features/retention/PolicyRow.tsx");
const screen = read("src/features/retention/RetentionScreen.tsx");
const requests = read("src/features/retention/DataRequestsScreen.tsx");
const purge = read("src/features/retention/PurgeDialog.tsx");

describe("retention UX audit fixes", () => {
  it("confirms before switching a record type to purge (ADM-02)", () => {
    expect(row).toContain("switchesToPurge");
    expect(row).toContain("ConfirmDialog");
    expect(row).toContain("irreversible");
  });
  it("uses the shared Select and shows why the switch is off (ADM-03)", () => {
    expect(row).not.toContain("<select");
    expect(requests).not.toContain("<select");
    expect(row).toContain("Not available for this record type yet.");
  });
  it("uses plain words and numbered steps (ADM-04, ADM-05)", () => {
    for (const text of [screen, purge]) {
      expect(text).not.toContain("cold storage");
      expect(text).not.toContain("working assumptions");
      expect(text).not.toContain("set in the database");
    }
    expect(screen).toContain("<ol");
    expect(screen).toContain('aria-describedby="retention-steps"');
  });
  it("has no dead-end database wording (ADM-06)", () => {
    expect(requests).not.toContain("0137");
    expect(requests).toContain("Contact");
  });
  it("names the requester in row labels (ADM-07)", () => {
    expect(requests).toContain("Status for ${request.requester_name}");
    expect(requests).toContain("What was done for ${request.requester_name}");
  });
  it("confirms retention years and anonymising (ADM-08)", () => {
    expect(requests).toContain("Change retention to");
    expect(requests).toContain("typedWord={ANONYMISE_CONFIRMATION_WORD}");
  });
  it("routes show AccessDenied and a loading state (ADM-14)", () => {
    for (const f of ["data-retention", "data-requests"]) {
      const t = read(`src/routes/_authenticated/${f}.tsx`);
      expect(t).toContain("<AccessDenied");
      expect(t).toContain("<LoadingState");
    }
  });
});
