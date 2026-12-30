/** Issue 60: which Admins see the only HR person's requests on the Approvals page. */
import { describe, expect, test } from "bun:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";

import { Route } from "@/routes/_authenticated/approvals";
import type { Role } from "@/lib/roles";

async function approvalsPageFor(roles: Role[]): Promise<string> {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const employee = {
    id: "emp-1",
    user_id: "u-1",
    name: "Founder",
    email: "founder@example.test",
    team_id: "team-1",
    active: true,
    status: "active",
  };
  for (const [key, data] of [
    [["codes"], []],
    [["teams"], []],
    [["manager-links"], []],
    [["employees"], [employee]],
    [["chains"], []],
    [["requests", "queue"], []],
    [["roles"], []],
    [["policy-warning-thresholds"], []],
    [["me"], { userId: "u-1", email: employee.email, roles, employee }],
    [
      ["requests", "sole-hr"],
      {
        needsUpdate: false,
        requests: [
          {
            id: "req-1",
            kind: "leave",
            employeeName: "Asha (HR)",
            codeLabel: "Casual Leave",
            date: "2027-02-10",
            slot: "full_day",
            note: null,
          },
        ],
      },
    ],
  ] as const) {
    client.setQueryData(key, data);
  }
  const Page = Route.options.component!;
  const root = createRootRoute({
    component: () =>
      React.createElement(
        QueryClientProvider,
        { client },
        React.createElement(Page),
      ),
  });
  const router = createRouter({
    routeTree: root,
    history: createMemoryHistory({ initialEntries: ["/approvals"] }),
  });
  await router.load();
  return renderToString(React.createElement(RouterProvider, { router }));
}

describe("Approvals page and the only HR person's requests", () => {
  test("an Admin with no other role sees HR's request", async () => {
    expect(await approvalsPageFor(["admin"])).toContain("Asha (HR)");
  });

  test("an Admin who is also a manager sees HR's request", async () => {
    expect(await approvalsPageFor(["admin", "manager"])).toContain("Asha (HR)");
  });

  test("an Admin who is also a team lead sees HR's request", async () => {
    expect(await approvalsPageFor(["admin", "team_lead"])).toContain(
      "Asha (HR)",
    );
  });
});
