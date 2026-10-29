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

import { NeedsAttentionQueue } from "@/components/home/NeedsAttentionQueue";
import { filterTodayRoster } from "@/lib/today-roster";

describe("NeedsAttentionQueue (Ticket 15)", () => {
  let queryClient: QueryClient;

  const mockCodes = [
    {
      id: "c-p",
      short_code: "P",
      label: "Present",
      color: "#10b981",
      archived: false,
    },
    {
      id: "c-wfh",
      short_code: "WFH",
      label: "Work From Home",
      color: "#6366f1",
      archived: false,
    },
    {
      id: "c-cl",
      short_code: "CL",
      label: "Casual Leave",
      color: "#f59e0b",
      archived: false,
      payroll_treatment: "leave_deduction",
    },
  ];

  const mockTeams = [
    { id: "team-eng", name: "Engineering", lead_employee_id: "emp-lead-1" },
    { id: "team-sales", name: "Sales", lead_employee_id: "emp-lead-2" },
  ];

  const mockManagerLinks = [
    { manager_employee_id: "emp-mgr-1", team_id: "team-eng" },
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
      id: "emp-sales-1",
      user_id: "u-sales-1",
      name: "Sales Rep",
      email: "sales1@example.com",
      team_id: "team-sales",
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
        {
          stage_order: 2,
          approver_role: "manager" as const,
          timeout_days: null,
        },
      ],
    },
  ];

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    queryClient.setQueryData(["codes"], mockCodes);
    queryClient.setQueryData(["teams"], mockTeams);
    queryClient.setQueryData(["manager-links"], mockManagerLinks);
    queryClient.setQueryData(["employees"], mockEmployees);
    queryClient.setQueryData(["chains"], mockChains);
    queryClient.setQueryData(["salary-rules"], []);
    queryClient.setQueryData(["holidays"], []);
  });

  async function renderQueue(props: { limit?: number } = {}) {
    const rootRoute = createRootRoute({
      component: () =>
        React.createElement(
          QueryClientProvider,
          { client: queryClient },
          React.createElement(NeedsAttentionQueue, props),
        ),
    });
    const router = createRouter({
      routeTree: rootRoute,
      history: createMemoryHistory({ initialEntries: ["/home"] }),
    });
    await router.load();
    const raw = renderToString(React.createElement(RouterProvider, { router }));
    return raw.replace(/<!--.*?-->/g, "");
  }

  it("renders empty state when there are no pending approvals or unmarked direct reports", async () => {
    queryClient.setQueryData(["me"], {
      userId: "u-lead-1",
      email: "lead1@example.com",
      roles: ["team_lead"],
      employee: mockEmployees[0],
    });
    queryClient.setQueryData(["requests", "scope"], []);
    queryClient.setQueryData(
      ["entries", "day", new Date().toISOString().slice(0, 10)],
      [
        {
          employee_id: "emp-lead-1",
          code_id: "c-p",
          approval_state: "approved",
        },
        {
          employee_id: "emp-dev-1",
          code_id: "c-p",
          approval_state: "approved",
        },
      ],
    );

    const html = await renderQueue();
    expect(html).toContain("All caught up");
    expect(html).toContain(
      "Pending leave requests and unmarked direct reports for today will appear here",
    );
  });

  it("displays pending approvals with coverage conflict and note flags", async () => {
    const today = new Date().toISOString().slice(0, 10);
    queryClient.setQueryData(["me"], {
      userId: "u-lead-1",
      email: "lead1@example.com",
      roles: ["team_lead"],
      employee: mockEmployees[0],
    });

    const requests = [
      {
        id: "req-1",
        employee_id: "emp-dev-1",
        code_id: "c-cl",
        date: today,
        status: "pending",
        current_stage: 1,
        chain_id: "chain-1",
        note: "Attending family function",
        events: [],
      },
      {
        id: "req-2",
        employee_id: "emp-lead-1",
        code_id: "c-cl",
        date: today,
        status: "pending",
        current_stage: 1,
        chain_id: "chain-1",
        events: [],
      },
    ];

    queryClient.setQueryData(["requests", "scope"], requests);
    queryClient.setQueryData(
      ["entries", "day", today],
      [
        {
          employee_id: "emp-lead-1",
          code_id: "c-p",
          approval_state: "approved",
        },
        {
          employee_id: "emp-dev-1",
          code_id: "c-p",
          approval_state: "approved",
        },
      ],
    );

    const html = await renderQueue();
    expect(html).toContain("Leave Approvals");
    expect(html).toContain("Dev One");
    expect(html).toContain("Note attached");
    expect(html).toContain("Coverage Conflict");
  });

  it("handles overflow link when approvals exceed limit", async () => {
    const today = new Date().toISOString().slice(0, 10);
    queryClient.setQueryData(["me"], {
      userId: "u-lead-1",
      email: "lead1@example.com",
      roles: ["team_lead"],
      employee: mockEmployees[0],
    });

    const manyRequests = Array.from({ length: 5 }, (_, i) => ({
      id: `req-${i}`,
      employee_id: "emp-dev-1",
      code_id: "c-cl",
      date: `2026-10-2${i}`,
      status: "pending",
      current_stage: 1,
      chain_id: "chain-1",
      events: [],
    }));

    queryClient.setQueryData(["requests", "scope"], manyRequests);
    queryClient.setQueryData(
      ["entries", "day", today],
      [
        {
          employee_id: "emp-lead-1",
          code_id: "c-p",
          approval_state: "approved",
        },
        {
          employee_id: "emp-dev-1",
          code_id: "c-p",
          approval_state: "approved",
        },
      ],
    );

    const html = await renderQueue({ limit: 2 });
    expect(html).toContain("+3 more in Approvals");
    expect(html).toContain('href="/approvals"');
  });

  it("displays today's unmarked direct reports and offers batch action with code picker", async () => {
    const today = new Date().toISOString().slice(0, 10);
    queryClient.setQueryData(["me"], {
      userId: "u-lead-1",
      email: "lead1@example.com",
      roles: ["team_lead"],
      employee: mockEmployees[0],
    });

    queryClient.setQueryData(["requests", "scope"], []);
    queryClient.setQueryData(
      ["entries", "day", today],
      [
        {
          employee_id: "emp-lead-1",
          code_id: "c-p",
          approval_state: "approved",
        },
      ],
    );

    const html = await renderQueue();
    expect(html).toContain("Today&#x27;s Unmarked Direct Reports (1)");
    expect(html).toContain("Dev One");
    expect(html).toContain("Mark All Present (1)");
    expect(html).toContain("Override code for Dev One");
    expect(html).toContain("WFH — Work From Home");
  });

  it("enforces hierarchy scoping: team lead cannot see members of other teams", () => {
    const today = new Date().toISOString().slice(0, 10);
    const scopedSummary = filterTodayRoster({
      employees: mockEmployees,
      today,
      entries: [],
      codes: mockCodes,
      teamIds: ["team-eng"],
    });

    expect(scopedSummary.unmarked.map((e) => e.id)).toContain("emp-dev-1");
    expect(scopedSummary.unmarked.map((e) => e.id)).not.toContain(
      "emp-sales-1",
    );
  });
});
