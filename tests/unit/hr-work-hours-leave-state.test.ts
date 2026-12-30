import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// The leave read feeds "on leave" on the HR dashboard. Its loading and error states must reach
// the dashboard's query state, or people on leave show as "not checked in" while it loads or fails.
const dash = readFileSync(
  join(
    import.meta.dir,
    "../../src/features/work-hours/HrWorkHoursDashboard.tsx",
  ),
  "utf8",
);

function dashboardQueryBlock(): string {
  const start = dash.indexOf("const dashboardQuery = {");
  expect(start).toBeGreaterThanOrEqual(0);
  return dash.slice(start, dash.indexOf("};", start));
}

describe("HR work-hours dashboard leave read", () => {
  it("reads leave through a query whose state the dashboard uses", () => {
    expect(dash).toContain(
      "const leaveQ = useQuery(requestsOnDateQuery(date));",
    );
    const block = dashboardQueryBlock();
    expect(block).toContain("leaveQ.isPending");
    expect(block).toContain("leaveQ.isError");
    expect(block).toContain("leaveQ.error");
    expect(block).toContain("leaveQ.refetch()");
  });
});
