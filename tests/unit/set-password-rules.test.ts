import { describe, expect, it } from "bun:test";

import { PASSWORD_RULES } from "@/routes/set-password";
import { validatePasswordComplexity } from "@/lib/security";

/**
 * One password per rule in validatePasswordComplexity. Each breaks only that
 * rule and satisfies all the others, so the validator's error names that rule.
 */
const BREAKS_ONLY: Array<{ key: string; password: string; error: string }> = [
  {
    key: "length",
    password: "Aa1!",
    error: "Password must be at least 8 characters long.",
  },
  {
    key: "uppercase",
    password: "abcdefg1!",
    error: "Password must contain at least one uppercase letter (A-Z).",
  },
  {
    key: "lowercase",
    password: "ABCDEFG1!",
    error: "Password must contain at least one lowercase letter (a-z).",
  },
  {
    key: "number",
    password: "Abcdefgh!",
    error: "Password must contain at least one number (0-9).",
  },
  {
    key: "special",
    password: "Abcdefgh1",
    error:
      "Password must contain at least one special character (!@#$%^&*...).",
  },
];

describe("set-password checklist matches validatePasswordComplexity", () => {
  it("accepts a password that satisfies every rule", () => {
    expect(validatePasswordComplexity("Abcdefg1!")).toEqual({ valid: true });
  });

  for (const rule of BREAKS_ONLY) {
    it(`rejects a password that breaks only the ${rule.key} rule, and the checklist shows it`, () => {
      const result = validatePasswordComplexity(rule.password);
      expect(result.valid).toBe(false);
      expect(result.error).toBe(rule.error);

      expect(PASSWORD_RULES.map((r) => r.key)).toContain(rule.key);
    });
  }

  it("has a checklist item for every rule the validator enforces", () => {
    const checklistKeys = PASSWORD_RULES.map((r) => r.key).sort();
    const validatorKeys = BREAKS_ONLY.map((r) => r.key).sort();
    expect(checklistKeys).toEqual(validatorKeys);
  });

  it("lists the special-character rule with a visible example", () => {
    const special = PASSWORD_RULES.find((r) => r.key === "special");
    expect(special?.label).toMatch(/special character/i);
  });
});
