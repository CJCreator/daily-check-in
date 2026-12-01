import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  GRATUITY_WAIVER_REASON_REQUIRED,
  NOMINEE_REQUIRED,
  NOTICE_WAIVER_REASON_REQUIRED,
  computeCompletedYears,
  computeGratuity,
  exitCauseOf,
  gratuityPaidUnderAct,
  gratuityTenureSkipped,
  validateGratuityInputs,
} from "@/lib/fnf";
import { normalizeFnfSettingsInput } from "@/lib/fnf.functions";

const root = join(import.meta.dir, "..", "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

// Wave 4 item 3: gratuity rules.

describe("rounding of the final part-year (owner's policy, pinned)", () => {
  test("5 years 7 months counts as 6 years", () => {
    const t = computeCompletedYears("2020-01-01", "2025-08-01");
    expect(t.roundedYears).toBe(6);
  });

  test("5 years 5 months counts as 5 years", () => {
    const t = computeCompletedYears("2020-01-01", "2025-06-01");
    expect(t.roundedYears).toBe(5);
  });

  test("the threshold is a part-year of 182 days or more", () => {
    // 2020-01-01 to 2025-07-01: about 181.75 days into the sixth year, still 5.
    expect(computeCompletedYears("2020-01-01", "2025-07-01").roundedYears).toBe(
      5,
    );
    // One day later it is 182.75 days, so 6.
    expect(computeCompletedYears("2020-01-01", "2025-07-02").roundedYears).toBe(
      6,
    );
  });

  test("eligibility uses the unrounded tenure: 4 years 7 months is not 5", () => {
    const t = computeCompletedYears("2021-01-01", "2025-08-01");
    expect(t.roundedYears).toBe(5);
    expect(t.completedYears).toBeLessThan(5);
    expect(computeGratuity({ basicWage: 26000, ...t, minYears: 5 })).toBe(0);
  });

  test("the amount uses the rounded years: 15 x basic x years / 26", () => {
    const t = computeCompletedYears("2020-01-01", "2025-08-01");
    expect(computeGratuity({ basicWage: 26000, ...t })).toBe(90000);
  });
});

describe("Death or Disability Exit", () => {
  const twoYears = computeCompletedYears("2023-01-01", "2025-03-01");

  test("pays gratuity whatever the tenure", () => {
    expect(computeGratuity({ basicWage: 26000, ...twoYears })).toBe(0);
    expect(
      computeGratuity({ basicWage: 26000, ...twoYears, exitCause: "death" }),
    ).toBe(30000);
    expect(
      computeGratuity({
        basicWage: 26000,
        ...twoYears,
        exitCause: "disability",
      }),
    ).toBe(30000);
  });

  test("is paid under the Act (tax-free up to the limit); a plain waiver is not", () => {
    const base = { gratuity: 30000, completedYears: 2.16, minYears: 5 };
    expect(gratuityPaidUnderAct({ ...base, exitCause: "death" })).toBe(true);
    expect(gratuityPaidUnderAct({ ...base, exitCause: null })).toBe(false);
    expect(
      gratuityPaidUnderAct({ ...base, completedYears: 6, exitCause: null }),
    ).toBe(true);
    expect(
      gratuityPaidUnderAct({ ...base, gratuity: 0, exitCause: "death" }),
    ).toBe(false);
  });

  test("skips the tenure rule; only death and disability count as a cause", () => {
    expect(
      gratuityTenureSkipped({ gratuityWaived: false, exitCause: "death" }),
    ).toBe(true);
    expect(
      gratuityTenureSkipped({ gratuityWaived: false, exitCause: null }),
    ).toBe(false);
    expect(exitCauseOf("Death")).toBeNull();
    expect(exitCauseOf("resignation")).toBeNull();
    expect(exitCauseOf("disability")).toBe("disability");
  });

  test("needs a nominee or legal heir with a relationship", () => {
    expect(() => validateGratuityInputs({ exit_cause: "death" })).toThrow(
      NOMINEE_REQUIRED,
    );
    expect(() =>
      validateGratuityInputs({ exit_cause: "death", nominee_name: "Asha Rao" }),
    ).toThrow(NOMINEE_REQUIRED);
    const ok = validateGratuityInputs({
      exit_cause: "death",
      nominee_name: "  Asha Rao ",
      nominee_relationship: "Spouse",
      gratuity_waived: true,
    });
    expect(ok.nominee_name).toBe("Asha Rao");
    expect(ok.nominee_relationship).toBe("Spouse");
    // The tenure rule never applies, so there is no waiver to explain.
    expect(ok.gratuity_waived).toBe(false);
  });

  test("any other exit keeps no nominee", () => {
    const ok = validateGratuityInputs({ nominee_name: "Asha Rao" });
    expect(ok.exit_cause).toBeNull();
    expect(ok.nominee_name).toBeNull();
  });
});

describe("waivers need a stored reason", () => {
  test("notice waiver without a reason is refused", () => {
    expect(() => validateGratuityInputs({ notice_waived: true })).toThrow(
      NOTICE_WAIVER_REASON_REQUIRED,
    );
    expect(() =>
      validateGratuityInputs({
        notice_waived: true,
        notice_waiver_reason: " ok ",
      }),
    ).toThrow(NOTICE_WAIVER_REASON_REQUIRED);
  });

  test("gratuity waiver without a reason is refused", () => {
    expect(() => validateGratuityInputs({ gratuity_waived: true })).toThrow(
      GRATUITY_WAIVER_REASON_REQUIRED,
    );
  });

  test("reasons are kept, trimmed; no waiver keeps no reason", () => {
    const ok = validateGratuityInputs({
      notice_waived: true,
      notice_waiver_reason: "  Joined a client early, agreed by CEO ",
      gratuity_waived: true,
      gratuity_waiver_reason: "Long service before a group transfer",
    });
    expect(ok.notice_waiver_reason).toBe(
      "Joined a client early, agreed by CEO",
    );
    expect(ok.gratuity_waiver_reason).toBe(
      "Long service before a group transfer",
    );
    expect(
      validateGratuityInputs({ notice_waiver_reason: "left over text" })
        .notice_waiver_reason,
    ).toBeNull();
  });

  test("saveFnfDraft validates with these rules and stores the reasons", () => {
    const src = read("src/lib/fnf.functions.ts");
    expect(src).toContain("validateGratuityInputs");
    expect(src).toContain("gratuity_waiver_reason");
    expect(src).toContain("nominee_relationship");
  });

  test("migration 0129 adds the columns without a check that could lock old drafts", () => {
    const sql = read("drizzle/migrations/0129_exit_reason_nominee.sql");
    for (const col of [
      "exit_cause",
      "nominee_name",
      "nominee_relationship",
      "gratuity_waiver_reason",
      "owner_confirm_reason",
    ])
      expect(sql).toContain(col);
    expect(sql).not.toMatch(/DISABLE ROW LEVEL SECURITY/i);
  });
});

describe("settlement routes (follow-ups)", () => {
  const src = read("src/lib/fnf.functions.ts");

  test("notice divisor setting is normalised", () => {
    expect(
      normalizeFnfSettingsInput({ notice_divisor: "calendar_days" } as any)
        .notice_divisor,
    ).toBe("calendar_days");
    expect(
      normalizeFnfSettingsInput({ notice_divisor: "bogus" } as any)
        .notice_divisor,
    ).toBeNull();
  });

  test("HR-only checks use the session actor", () => {
    const count = src.split("requireHrPreparer(db, context.userId)").length - 1;
    expect(count).toBeGreaterThanOrEqual(7);
  });

  test("the statement says Notice Buyout", () => {
    expect(src).toContain("Notice Buyout (");
    expect(src).not.toContain("Notice Shortfall (");
  });

  test("self-confirm as payroll owner asks for a reason", () => {
    expect(src).toContain("OWNER_CONFIRM_REASON_REQUIRED");
  });
});
