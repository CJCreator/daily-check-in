import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { validateSendNotificationInput } from "../../src/lib/notify-email.functions";
import { resolveOptionalHolidayQuota } from "../../src/lib/holidays.functions";

const ROOT = join(import.meta.dir, "..", "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

const APP = "https://app.example.com";

function input(redirectTo: string) {
  return {
    employeeIds: ["emp-1"],
    template: "welcome" as const,
    subject: "",
    body: "",
    redirectTo,
  };
}

/* ---------------------------------------------------------------- SRV-16 */

describe("SRV-16: sendNotificationEmails sanitises redirectTo like the other invite paths", () => {
  const saved = {
    APP_URL: process.env["APP_URL"],
    NODE_ENV: process.env["NODE_ENV"],
  };

  beforeEach(() => {
    process.env["APP_URL"] = APP;
    process.env["NODE_ENV"] = "test";
  });

  afterEach(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it("accepts the /set-password link the UI sends on the app origin", () => {
    const out = validateSendNotificationInput(input(`${APP}/set-password`));
    expect(out.redirectTo).toBe(`${APP}/set-password`);
  });

  it("accepts the /auth route on the app origin", () => {
    const out = validateSendNotificationInput(input(`${APP}/auth`));
    expect(out.redirectTo).toBe(`${APP}/auth`);
  });

  it("rejects an https URL on a foreign origin (open redirect)", () => {
    expect(() =>
      validateSendNotificationInput(input("https://evil.example/set-password")),
    ).toThrow(/domain does not match/);
  });

  it("rejects a same-origin URL on a non-auth path", () => {
    expect(() =>
      validateSendNotificationInput(input(`${APP}/dashboard`)),
    ).toThrow(/authentication path/);
  });

  it("rejects a path-traversal attempt that normalises to a non-auth path", () => {
    expect(() =>
      validateSendNotificationInput(input(`${APP}/set-password/../../admin`)),
    ).toThrow(/authentication path/);
  });

  it("rejects non-http(s) schemes", () => {
    expect(() =>
      validateSendNotificationInput(input("javascript:alert(1)")),
    ).toThrow(/Invalid link/);
  });

  it("fails closed in production when APP_URL is missing", () => {
    delete process.env["APP_URL"];
    process.env["NODE_ENV"] = "production";
    expect(() =>
      validateSendNotificationInput(input(`${APP}/set-password`)),
    ).toThrow(/APP_URL must be configured/);
  });

  it("still validates the other fields unchanged", () => {
    expect(() =>
      validateSendNotificationInput({
        ...input(`${APP}/set-password`),
        employeeIds: [],
      }),
    ).toThrow(/Pick at least one person/);
  });
});

/* ---------------------------------------------------------------- SRV-17 */

describe("SRV-17: the three ungated config reads are intentional and non-sensitive", () => {
  it("getWeekOffRules selects only the week-off columns from salary_rules", () => {
    const src = read("src/lib/week-off.functions.ts");
    expect(src).toMatch(/SRV-17/);
    expect(src).toMatch(
      /\.from\("salary_rules"\)\s*\.select\("team_id, week_off_pattern, custom_week_off_days"\)/,
    );
    // No pay figures may ride along on this ungated read.
    expect(src).not.toMatch(/basic|salary_amount|ctc|gross|pay_/i);
  });

  it("listCompanyHolidays is marked as an ungated read of company_holidays only", () => {
    const src = read("src/lib/holidays.functions.ts");
    const block = src.slice(
      src.indexOf("// SRV-17: intentionally NOT permission-gated. It reads"),
      src.indexOf("export async function assertHolidayNotInLockedPayroll"),
    );
    expect(block).toMatch(/export const listCompanyHolidays/);
    expect(block).toMatch(/SRV-17/);
    expect(block).toMatch(/\.from\("company_holidays"\)/);
    expect(block).not.toMatch(/salary|payroll|employees/i);
  });

  it("getOptionalHolidayQuota exposes only the single quota number", async () => {
    const calls: { table?: string; cols?: string }[] = [];
    const fakeDb: any = {
      from: (table: string) => {
        const rec: { table?: string; cols?: string } = { table };
        calls.push(rec);
        return {
          select: (cols: string) => {
            rec.cols = cols;
            return {
              eq: () => ({
                maybeSingle: async () => ({
                  data: { optional_holiday_quota: 3 },
                  error: null,
                }),
              }),
            };
          },
        };
      },
    };

    await expect(resolveOptionalHolidayQuota(fakeDb)).resolves.toBe(3);
    expect(calls).toEqual([
      { table: "company_profile", cols: "optional_holiday_quota" },
    ]);

    const src = read("src/lib/holidays.functions.ts");
    expect(src).toMatch(/SRV-17/);
  });
});
