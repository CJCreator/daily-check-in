import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { validateSendNotificationInput } from "../../src/lib/notify-email.functions";
import {
  fetchCompanyHolidays,
  resolveOptionalHolidayQuota,
} from "../../src/lib/holidays.functions";

/** The database client the holiday readers take. */
type AdminClient = Parameters<typeof fetchCompanyHolidays>[0];

/** The chainable query the holiday fake returns. */
type FakeHolidayChain = {
  select: (...args: unknown[]) => FakeHolidayChain;
  eq: (...args: unknown[]) => FakeHolidayChain;
  order: (...args: unknown[]) => Promise<{ data: unknown[]; error: null }>;
};

const ROOT = join(
  (import.meta as ImportMeta & { dir: string }).dir,
  "..",
  "..",
);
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

  it("fails closed in production when APP_URL is missing, with a generic message", () => {
    delete process.env["APP_URL"];
    process.env["NODE_ENV"] = "production";
    let message = "";
    try {
      validateSendNotificationInput(input(`${APP}/set-password`));
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toBe("Invalid redirect destination.");
    expect(message).not.toMatch(/APP_URL|configur/i);
  });

  it("refuses a redirect outside production when APP_URL is unset (development needs APP_URL)", () => {
    delete process.env["APP_URL"];
    for (const nodeEnv of ["development", "test"]) {
      process.env["NODE_ENV"] = nodeEnv;
      let message = "";
      try {
        validateSendNotificationInput(input(`${APP}/set-password`));
      } catch (err) {
        message = (err as Error).message;
      }
      expect(message).toBe("Invalid redirect destination.");
    }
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
  // TEXT GUARD (not behavioural): getWeekOffRules is a createServerFn and
  // cannot be invoked outside a request, and week-off.functions.ts has no
  // exported core to call. This only checks the source text.
  it("TEXT GUARD: getWeekOffRules source selects only the week-off columns from salary_rules", () => {
    const src = read("src/lib/week-off.functions.ts");
    expect(src).toMatch(/SRV-17/);
    expect(src).toMatch(
      /\.from\("salary_rules"\)\s*\.select\("team_id, week_off_pattern, custom_week_off_days"\)/,
    );
    // No pay figures may ride along on this ungated read.
    expect(src).not.toMatch(/basic|salary_amount|ctc|gross|pay_/i);
  });

  it("fetchCompanyHolidays filters by year, orders by date, and returns only the public holiday fields", async () => {
    const calls: { method: string; args: unknown[] }[] = [];
    const rows = [
      {
        id: "h2",
        date: "2026-12-25",
        name: "Christmas",
        is_optional: false,
        year: 2026,
        location_id: null,
        created_at: "2026-01-02T00:00:00Z",
        // A column the response must never carry, even if one is added later.
        internal_note: "not for employees",
        salary_amount: 99999,
      },
    ];
    const chain: FakeHolidayChain = {
      select: (...args: unknown[]) => (
        calls.push({ method: "select", args }),
        chain
      ),
      eq: (...args: unknown[]) => (calls.push({ method: "eq", args }), chain),
      order: (...args: unknown[]) => {
        calls.push({ method: "order", args });
        return Promise.resolve({ data: rows, error: null });
      },
    };
    const fakeDb = {
      from: (table: string) => {
        calls.push({ method: "from", args: [table] });
        return chain;
      },
    };

    const out = await fetchCompanyHolidays(
      fakeDb as unknown as AdminClient,
      2026,
    );

    expect(calls).toEqual([
      { method: "from", args: ["company_holidays"] },
      { method: "select", args: ["*"] },
      { method: "eq", args: ["year", 2026] },
      { method: "order", args: ["date", { ascending: true }] },
    ]);
    expect(out).toEqual([
      {
        id: "h2",
        date: "2026-12-25",
        holiday_date: "2026-12-25",
        name: "Christmas",
        is_optional: false,
        year: 2026,
        location_id: null,
        created_at: "2026-01-02T00:00:00Z",
      },
    ]);
    expect(Object.keys(out[0]!).sort()).toEqual(
      [
        "created_at",
        "date",
        "holiday_date",
        "id",
        "is_optional",
        "location_id",
        "name",
        "year",
      ].sort(),
    );
  });

  it("getOptionalHolidayQuota exposes only the single quota number", async () => {
    const calls: { table?: string; cols?: string }[] = [];
    const fakeDb = {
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

    await expect(
      resolveOptionalHolidayQuota(fakeDb as unknown as AdminClient),
    ).resolves.toBe(3);
    expect(calls).toEqual([
      { table: "company_profile", cols: "optional_holiday_quota" },
    ]);

    const src = read("src/lib/holidays.functions.ts");
    expect(src).toMatch(/SRV-17/);
  });
});
