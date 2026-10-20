import test from "node:test";
import assert from "node:assert/strict";

import { stageApproverUserIds } from "../../src/lib/notify.server";

const employees: Record<
  string,
  {
    user_id: string | null;
    status: string;
    active: boolean;
    team_id: string;
  }
> = {
  "emp-target": {
    user_id: "user-target",
    status: "active",
    active: true,
    team_id: "team-1",
  },
  "emp-lead": {
    user_id: "user-lead",
    status: "active",
    active: true,
    team_id: "team-1",
  },
  "emp-manager": {
    user_id: "user-manager",
    status: "active",
    active: true,
    team_id: "team-2",
  },
};

function database() {
  return {
    from(table: string) {
      if (table === "employees") {
        return {
          select(columns: string) {
            if (columns === "user_id") {
              return {
                eq: (_column: string, id: string) => ({
                  maybeSingle: async () => ({ data: employees[id] ?? null }),
                }),
              };
            }
            if (columns === "team_id") {
              return {
                eq: (_column: string, id: string) => ({
                  maybeSingle: async () => ({ data: employees[id] ?? null }),
                }),
              };
            }
            return {
              in: async (_column: string, ids: string[]) => ({
                data: ids
                  .map((id) => employees[id])
                  .filter((row): row is NonNullable<typeof row> =>
                    Boolean(row),
                  ),
              }),
            };
          },
        };
      }
      if (table === "teams") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { lead_employee_id: "emp-lead" },
              }),
            }),
          }),
        };
      }
      if (table === "manager_teams") {
        return {
          select: () => ({
            eq: async () => ({
              data: [{ manager_employee_id: "emp-manager" }],
            }),
          }),
        };
      }
      throw new Error(`unexpected table ${table}`);
    },
  };
}

test("Approval notifications: a step-in manager is notified for a team-lead step", async () => {
  const userIds = await stageApproverUserIds(
    database(),
    { stage_order: 1, approver_role: "team_lead", timeout_days: null },
    "emp-target",
  );

  assert.deepEqual(userIds.sort(), ["user-lead", "user-manager"]);
});
