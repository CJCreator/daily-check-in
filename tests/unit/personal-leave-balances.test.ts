/**
 * UIS-03: "Your leave balance" showed every employee's rows as HR's own because `leaveBalancesQuery`
 * has no employee filter and relies on RLS. The personal query and the pure scoping behind it must
 * keep only the signed-in employee's rows, one per leave type and year.
 */
import { afterEach, describe, expect, it } from "bun:test";
import { supabase } from "@/integrations/supabase/client";
import {
  companyProfileQuery,
  leaveBalancesQuery,
  myLeaveBalancesQuery,
  scopeLeaveBalancesToEmployee,
  type LeaveBalance,
} from "@/lib/data";

const row = (
  employee_id: string,
  code_id: string | null,
  year = 2026,
  extra: Partial<LeaveBalance> = {},
): LeaveBalance => ({
  id: `${employee_id}-${code_id}-${year}-${extra.updated_at ?? ""}`,
  employee_id,
  code_id,
  year,
  carried_forward_days: 0,
  accrued_days: 10,
  used_days: 2,
  ...extra,
});

// The pre-fix shape: what RLS hands an HR user from the unscoped query.
const everyone: LeaveBalance[] = [
  row("hr", "cl"),
  row("hr", "sl"),
  row("e1", "cl"),
  row("e1", "sl"),
  row("e2", "cl"),
  row("hr", "cl", 2025),
];

/** The PostgREST client behind the Supabase client; only `from` is faked here. */
type PostgrestLike = { from: (...a: unknown[]) => unknown };

describe("scopeLeaveBalancesToEmployee", () => {
  it("keeps only the signed-in employee's rows (fails on the pre-fix all-employees list)", () => {
    const own = scopeLeaveBalancesToEmployee(everyone, "hr");
    expect(own).toHaveLength(3);
    expect(own.every((r) => r.employee_id === "hr")).toBe(true);
  });

  it("yields one row per leave type for a year, so React keys per leave type are unique", () => {
    const own = scopeLeaveBalancesToEmployee(everyone, "hr").filter(
      (r) => r.year === 2026,
    );
    const keys = own.map((r) => r.code_id);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.sort()).toEqual(["cl", "sl"]);
  });

  it("collapses a duplicated (employee, type, year) row to the most recently updated one", () => {
    const stale = row("hr", "cl", 2026, {
      used_days: 1,
      updated_at: "2026-01-01T00:00:00Z",
    });
    const fresh = row("hr", "cl", 2026, {
      used_days: 4,
      updated_at: "2026-03-01T00:00:00Z",
    });
    const own = scopeLeaveBalancesToEmployee([fresh, stale], "hr");
    expect(own).toHaveLength(1);
    expect(own[0]!.used_days).toBe(4);
    // Order of input must not matter.
    expect(
      scopeLeaveBalancesToEmployee([stale, fresh], "hr")[0]!.used_days,
    ).toBe(4);
  });

  it("keeps different years of the same leave type apart", () => {
    const years = scopeLeaveBalancesToEmployee(everyone, "hr")
      .filter((r) => r.code_id === "cl")
      .map((r) => r.year)
      .sort();
    expect(years).toEqual([2025, 2026]);
  });

  it("returns nothing until the employee is known", () => {
    expect(scopeLeaveBalancesToEmployee(everyone, null)).toEqual([]);
    expect(scopeLeaveBalancesToEmployee(everyone, undefined)).toEqual([]);
    expect(scopeLeaveBalancesToEmployee(everyone, "")).toEqual([]);
  });

  it("returns nothing for an employee without balances", () => {
    expect(scopeLeaveBalancesToEmployee(everyone, "nobody")).toEqual([]);
  });

  it("does not mutate the input", () => {
    const copy = everyone.map((r) => ({ ...r }));
    scopeLeaveBalancesToEmployee(everyone, "hr");
    expect(everyone).toEqual(copy);
  });
});

describe("myLeaveBalancesQuery", () => {
  it("is keyed per employee under the shared leave-balances prefix, so invalidation reaches it", () => {
    expect(myLeaveBalancesQuery("hr").queryKey).toEqual([
      "leave-balances",
      "employee",
      "hr",
    ]);
    expect(myLeaveBalancesQuery(undefined).queryKey).toEqual([
      "leave-balances",
      "employee",
      "none",
    ]);
    expect(myLeaveBalancesQuery("hr").queryKey[0]).toBe(
      leaveBalancesQuery.queryKey[0],
    );
  });

  it("is a different query from the all-employees list HR uses on Policies > Leave balances", () => {
    expect(myLeaveBalancesQuery("hr").queryKey).not.toEqual(
      leaveBalancesQuery.queryKey,
    );
    expect(leaveBalancesQuery.queryKey).toEqual(["leave-balances"]);
  });

  it("resolves to an empty list without touching the network when the employee is unknown", async () => {
    const q = myLeaveBalancesQuery(null);
    await expect(
      (q.queryFn as () => Promise<LeaveBalance[]>)(),
    ).resolves.toEqual([]);
  });
});

/**
 * UIS-01 (client part): the browser's company_profile read can fail (a 403 on a column the
 * `authenticated` role cannot see). The query must surface that as an error the screen can show,
 * not swallow it into `null` and blank the branding everywhere.
 */
describe("companyProfileQuery", () => {
  // The exported `supabase` is a get-only Proxy over a lazily created client, so assigning
  // `supabase.from` is a no-op. `SupabaseClient.from` delegates to `this.rest.from`, and `rest`
  // is the real PostgrestClient instance, so patching it there keeps the test off the network.
  //
  // The lazy client needs a URL and publishable key to be created. The test preload removes
  // SUPABASE_URL, and a clean checkout has no .env, so supply inert placeholders just while the
  // client is created (every call below is stubbed, nothing reaches the network), then put the
  // environment back so no other test file sees them.
  const ENV_KEYS = ["SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY"] as const;
  const savedEnv = ENV_KEYS.map((k) => [k, process.env[k]] as const);
  process.env["SUPABASE_URL"] ||= "http://127.0.0.1:9";
  process.env["SUPABASE_PUBLISHABLE_KEY"] ||= "test-publishable-key";
  let rest: PostgrestLike;
  try {
    rest = (supabase as unknown as { rest: PostgrestLike }).rest;
  } finally {
    for (const [k, v] of savedEnv) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
  const originalFrom = rest.from;
  afterEach(() => {
    rest.from = originalFrom;
  });

  /** A minimal builder stub: every call chains back to itself and the terminal resolves to `result`. */
  function stubFrom(result: { data: unknown; error: unknown }) {
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "eq"]) chain[m] = () => chain;
    chain.maybeSingle = async () => result;
    rest.from = () => chain;
  }

  const run = () => (companyProfileQuery.queryFn as () => Promise<unknown>)();

  it("throws when the read fails (fails on the pre-fix silent null)", async () => {
    stubFrom({
      data: null,
      error: {
        message: "permission denied for table company_profile",
        code: "42501",
      },
    });
    // dbError maps the raw database text to a user-facing message; any rejection is the fix.
    await expect(run()).rejects.toBeInstanceOf(Error);
  });

  it("still returns the row on success", async () => {
    stubFrom({ data: { id: 1, brand_name: "Acme" }, error: null });
    await expect(run()).resolves.toEqual({ id: 1, brand_name: "Acme" });
  });

  it("returns null only when the row genuinely does not exist", async () => {
    stubFrom({ data: null, error: null });
    await expect(run()).resolves.toBeNull();
  });
});
