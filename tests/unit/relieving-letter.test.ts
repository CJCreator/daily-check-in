import { describe, expect, it } from "bun:test";
import {
  buildRelievingLetterText,
  canStateNoLiabilities,
  formatLetterDate,
} from "../../src/lib/relieving-letter";

const base = {
  employeeName: "Asha Rao",
  employeeCode: "E001",
  companyName: "Acme Pvt Ltd",
  joinDate: "2024-04-15",
  relievingDate: "2026-12-01",
  recoveryDemandAmount: 0 as number | string | null | undefined,
  clearanceStatuses: ["cleared", "cleared"] as string[],
};
const all = (i = base) => buildRelievingLetterText(i).paragraphs.join("\n");

describe("relieving letter", () => {
  it("writes dates like 1 December 2026", () => {
    expect(formatLetterDate("2026-12-01")).toBe("1 December 2026");
    expect(all()).toContain("from 15 April 2024 to 1 December 2026");
  });

  it("uses India time for timestamps", () => {
    expect(formatLetterDate(new Date("2026-11-30T19:00:00Z"))).toBe(
      "1 December 2026",
    );
  });

  it("states no liabilities when nothing owed and nothing waived", () => {
    expect(all()).toContain("no outstanding liabilities");
  });

  it("drops the line when money is owed", () => {
    expect(all({ ...base, recoveryDemandAmount: "100.00" })).not.toContain(
      "liabilities",
    );
  });

  it("drops the line when any clearance was waived", () => {
    expect(
      all({ ...base, clearanceStatuses: ["cleared", "waived"] }),
    ).not.toContain("liabilities");
  });

  it("treats a missing demand as owed", () => {
    expect(canStateNoLiabilities(undefined, [])).toBe(false);
    expect(canStateNoLiabilities(null, [])).toBe(false);
    expect(canStateNoLiabilities("0.00", [])).toBe(true);
  });

  it("is neutral: no performance, conduct, reason or salary wording", () => {
    const text = all().toLowerCase();
    for (const w of [
      "diligent",
      "contribution",
      "performance",
      "conduct",
      "resign",
      "terminat",
      "salary",
      "experience",
    ])
      expect(text).not.toContain(w);
  });
});
