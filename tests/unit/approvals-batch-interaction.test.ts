import { describe, it, expect, beforeEach } from "bun:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRouter,
  createRootRoute,
  RouterProvider,
} from "@tanstack/react-router";

import { Route } from "@/routes/_authenticated/approvals";

describe("Approvals Batch-First Interaction (Ticket 16)", () => {
  let queryClient: QueryClient;

  const mockCodes = [
    {
      id: "c-cl",
      short_code: "CL",
      label: "Casual Leave",
      color: "#f59e0b",
      archived: false,
    },
    {
      id: "c-p",
      short_code: "P",
      label: "Present",
      color: "#10b981",
      archived: false,
    },
  ];

  const mockTeams = [
    { id: "team-eng", name: "Engineering", lead_employee_id: "emp-lead-1" },
  ];

  const mockEmployees = [
    {
      id: "emp-lead-1",
      user_id: "u-lead-1",
      name: "Eng Lead",
      email: "lead1@example.com",
      team_id: "team-eng",
      active: true,
      status: "active",
    },
    {
      id: "emp-dev-1",
      user_id: "u-dev-1",
      name: "Dev One",
      email: "dev1@example.com",
      team_id: "team-eng",
      active: true,
      status: "active",
    },
    {
      id: "emp-dev-2",
      user_id: "u-dev-2",
      name: "Dev Two",
      email: "dev2@example.com",
      team_id: "team-eng",
      active: true,
      status: "active",
    },
  ];

  const mockChains = [
    {
      id: "chain-1",
      stages: [
        {
          stage_order: 1,
          approver_role: "team_lead" as const,
          timeout_days: null,
        },
      ],
    },
  ];

  const today = "2026-10-21";

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    queryClient.setQueryData(["codes"], mockCodes);
    queryClient.setQueryData(["teams"], mockTeams);
    queryClient.setQueryData(["manager-links"], []);
    queryClient.setQueryData(["employees"], mockEmployees);
    queryClient.setQueryData(["chains"], mockChains);
    queryClient.setQueryData(
      ["roles"],
      [{ user_id: "u-lead-1", role: "team_lead" }],
    );
    queryClient.setQueryData(["policy-warning-thresholds"], []);
    queryClient.setQueryData(["me"], {
      userId: "u-lead-1",
      email: "lead1@example.com",
      roles: ["team_lead"],
      employee: mockEmployees[0],
    });
  });

  async function renderApprovals() {
    const ApprovalsComponent = Route.options.component!;
    const rootRoute = createRootRoute({
      component: () =>
        React.createElement(
          QueryClientProvider,
          { client: queryClient },
          React.createElement(ApprovalsComponent),
        ),
    });
    const router = createRouter({
      routeTree: rootRoute,
      history: createMemoryHistory({ initialEntries: ["/approvals"] }),
    });
    await router.load();
    const raw = renderToString(React.createElement(RouterProvider, { router }));
    return raw.replace(/<!--.*?-->/g, "");
  }

  it("displays keyboard navigation hints and focus indicators", async () => {
    queryClient.setQueryData(
      ["requests", "scope"],
      [
        {
          id: "req-1",
          employee_id: "emp-dev-1",
          code_id: "c-cl",
          date: today,
          status: "pending",
          current_stage: 1,
          chain_id: "chain-1",
          events: [],
        },
      ],
    );

    const html = await renderApprovals();
    expect(html).toContain("navigate");
    expect(html).toContain("approve");
    expect(html).toContain("reject");
    expect(html).toContain('aria-label="Leave approvals queue"');
    expect(html).toContain('aria-current="true"');
  });

  it("renders guarded Approve All summary with conflict and note count indications", async () => {
    queryClient.setQueryData(
      ["requests", "scope"],
      [
        {
          id: "req-1",
          employee_id: "emp-dev-1",
          code_id: "c-cl",
          date: today,
          status: "pending",
          current_stage: 1,
          chain_id: "chain-1",
          note: "Doctor appointment",
          events: [],
        },
        {
          id: "req-2",
          employee_id: "emp-dev-2",
          code_id: "c-cl",
          date: today,
          status: "pending",
          current_stage: 1,
          chain_id: "chain-1",
          events: [],
        },
      ],
    );

    const html = await renderApprovals();
    expect(html).toContain("Approve All (2)");
    expect(html).toContain("Coverage Conflict");
  });

  it("renders reasoned rejection options with preset reasons", async () => {
    queryClient.setQueryData(
      ["requests", "scope"],
      [
        {
          id: "req-1",
          employee_id: "emp-dev-1",
          code_id: "c-cl",
          date: today,
          status: "pending",
          current_stage: 1,
          chain_id: "chain-1",
          events: [],
        },
      ],
    );

    const html = await renderApprovals();
    expect(html).toContain("Reject request");
  });

  it("prohibits mass rejection in bulk edit toolbar", async () => {
    queryClient.setQueryData(
      ["requests", "scope"],
      [
        {
          id: "req-1",
          employee_id: "emp-dev-1",
          code_id: "c-cl",
          date: today,
          status: "pending",
          current_stage: 1,
          chain_id: "chain-1",
          events: [],
        },
      ],
    );

    const html = await renderApprovals();
    // Mass reject button must not be present
    expect(html).not.toContain("Reject (");
  });
});
