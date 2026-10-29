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
import fs from "fs";
import path from "path";

import { Route } from "@/routes/_authenticated/report";

describe("Virtualized Report Grid and URL State (Ticket 19)", () => {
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
  ];

  const mockTeams = [
    { id: "t-eng", name: "Engineering" },
    { id: "t-ops", name: "Operations" },
  ];

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    queryClient.setQueryData(["codes"], mockCodes);
    queryClient.setQueryData(["teams"], mockTeams);
    queryClient.setQueryData(["payroll-runs"], []);
    queryClient.setQueryData(["payslip-employee-keys", ""], []);
    queryClient.setQueryData(["me"], {
      userId: "u-1",
      email: "hr@example.com",
      roles: ["hr_admin"],
      employee: { id: "emp-hr", name: "HR Admin", active: true },
    });
  });

  async function renderReport(initialPath = "/report") {
    const ReportComponent = Route.options.component!;
    const rootRoute = createRootRoute({
      component: () =>
        React.createElement(
          QueryClientProvider,
          { client: queryClient },
          React.createElement(ReportComponent),
        ),
    });
    const router = createRouter({
      routeTree: rootRoute,
      history: createMemoryHistory({ initialEntries: [initialPath] }),
    });
    await router.load();
    const raw = renderToString(React.createElement(RouterProvider, { router }));
    return raw.replace(/<!--.*?-->/g, "");
  }

  it("persists month, teamId, and search in URL query params via validateSearch", () => {
    const validated = Route.options.validateSearch!({
      month: "2026-08",
      teamId: "t-eng",
      search: "Aarav",
    });

    expect(validated.month).toBe("2026-08");
    expect(validated.teamId).toBe("t-eng");
    expect(validated.search).toBe("Aarav");
  });

  it("renders grid with accessible table semantics, sticky headers, and frozen employee column", async () => {
    queryClient.setQueryData(
      ["employees"],
      [
        {
          id: "emp-1",
          name: "Alice Smith",
          email: "alice@example.com",
          team_id: "t-eng",
          active: true,
        },
      ],
    );
    queryClient.setQueryData(["entries", "2026-10", "all"], []);

    const html = await renderReport("/report?month=2026-10");

    expect(html).toContain('role="grid"');
    expect(html).toContain('role="columnheader"');
    expect(html).toContain('role="rowheader"');
    expect(html).toContain('role="gridcell"');
    expect(html).toContain("sticky left-0");
    expect(html).toContain("sticky top-0");
    expect(html).toContain("Alice Smith");
  });

  it("applies windowing and row virtualization for large employee scales", () => {
    const reportPath = path.resolve(
      process.cwd(),
      "src/routes/_authenticated/report.tsx",
    );
    const code = fs.readFileSync(reportPath, "utf-8");

    // Must define row height, overscan, and visible row calculations
    expect(code).toContain("ROW_HEIGHT");
    expect(code).toContain("OVERSCAN");
    expect(code).toContain("visibleRows");
    expect(code).toContain("topSpacerHeight");
    expect(code).toContain("bottomSpacerHeight");
  });
});
