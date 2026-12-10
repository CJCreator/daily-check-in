/**
 * AUTH-02: the set-password checklist ticks off each rule live. checkPasswordRules must agree
 * with validatePasswordComplexity, the rule the save actually enforces.
 */
import { describe, expect, it } from "bun:test";

import { validatePasswordComplexity } from "@/lib/security";
import { backupCodesFileText } from "@/routes/mfa";
import { checkPasswordRules, PASSWORD_RULES } from "@/routes/set-password";

describe("backupCodesFileText", () => {
  it("lists every code on its own line under a plain heading", () => {
    const codes = ["AAAA-BBBB-CCCC", "DDDD-EEEE-FFFF"];
    const text = backupCodesFileText(codes);
    expect(text.startsWith("CheckInDaily backup codes")).toBe(true);
    for (const c of codes) expect(text.split("\n")).toContain(c);
    expect(text).toContain("Each code works once.");
  });
});

const BREAKS_ONLY: Record<string, string> = {
  length: "Aa1!",
  uppercase: "abcdefg1!",
  lowercase: "ABCDEFG1!",
  number: "Abcdefgh!",
  special: "Abcdefgh1",
};

describe("checkPasswordRules (AUTH-02)", () => {
  it("passes every rule for a valid password", () => {
    const result = checkPasswordRules("Abcdefg1!");
    expect(Object.values(result).every(Boolean)).toBe(true);
    expect(validatePasswordComplexity("Abcdefg1!").valid).toBe(true);
  });

  it("fails every rule for an empty password", () => {
    const result = checkPasswordRules("");
    expect(Object.values(result).some(Boolean)).toBe(false);
  });

  for (const [key, password] of Object.entries(BREAKS_ONLY)) {
    it(`fails only the ${key} rule for ${JSON.stringify(password)}`, () => {
      const result = checkPasswordRules(password);
      for (const rule of PASSWORD_RULES) {
        expect([rule.key, result[rule.key]]).toEqual([
          rule.key,
          rule.key !== key,
        ]);
      }
      expect(validatePasswordComplexity(password).valid).toBe(false);
    });
  }

  it("all rules pass exactly when the validator accepts the password", () => {
    const samples = [
      "",
      "short",
      "Abcdefg1!",
      "Abcdefg1 ",
      "Abcdefg1~",
      "abcdefgh",
      "ABCDEFGH12$",
      "Pässwörd1!",
      "Aa1!Aa1!",
      "Aa1!Aa1",
      "Abcdefg1_",
      "Abcdefg1€",
    ];
    for (const pw of samples) {
      const allPass = Object.values(checkPasswordRules(pw)).every(Boolean);
      expect([pw, allPass]).toEqual([pw, validatePasswordComplexity(pw).valid]);
    }
  });
});
