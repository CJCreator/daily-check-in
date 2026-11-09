import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { leaveBalancesQuery, ownLeaveBalancesQuery } from "@/lib/data";

const COCKPIT_SRC = readFileSync(
  join(
    (import.meta as ImportMeta & { dir: string }).dir,
    "../../src/components/home/CockpitHome.tsx",
  ),
  "utf8",
);

// The `balances` query call inside CockpitHome, e.g.
// const { data: balances = [] } = useQuery({ ...ownLeaveBalancesQuery(employeeId), enabled: !!employeeId });
const balancesCall = (() => {
  const m = COCKPIT_SRC.match(
    /const\s*\{\s*data:\s*balances\s*=\s*\[\]\s*\}\s*=\s*useQuery\(([\s\S]*?)\);\n/,
  );
  return m ? m[1] : null;
})();

describe("CockpitHome home balance chips are scoped to the viewer", () => {
  it("finds the balances useQuery call", () => {
    expect(balancesCall).not.toBeNull();
  });

  it("does not read the org-wide leaveBalancesQuery", () => {
    expect(COCKPIT_SRC).not.toMatch(/\bleaveBalancesQuery\b/);
    expect(balancesCall ?? "").not.toMatch(/\bleaveBalancesQuery\b/);
  });

  it("uses ownLeaveBalancesQuery(employeeId) gated on employeeId", () => {
    expect(balancesCall ?? "").toMatch(
      /\.\.\.ownLeaveBalancesQuery\(employeeId\)/,
    );
    expect(balancesCall ?? "").toMatch(/enabled:\s*!!employeeId/);
  });

  it("imports ownLeaveBalancesQuery from the data module", () => {
    expect(COCKPIT_SRC).toMatch(
      /\bownLeaveBalancesQuery\b[\s\S]*?from "@\/lib\/data"/,
    );
  });
});

describe("query keys keep own-balance cache entries per employee", () => {
  it("own-balance key is per employee and sits under the leave-balances prefix", () => {
    const a = ownLeaveBalancesQuery("emp-a").queryKey;
    const b = ownLeaveBalancesQuery("emp-b").queryKey;
    expect(a).not.toEqual(b);
    expect(a[0]).toBe("leave-balances");
  });

  it("org-wide key is distinct from every own-balance key", () => {
    expect(leaveBalancesQuery.queryKey).not.toEqual(
      ownLeaveBalancesQuery("emp-a").queryKey,
    );
  });
});
