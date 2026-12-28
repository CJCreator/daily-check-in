import { setDefaultTimeout } from "bun:test";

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
import { readReportSources } from "./report-sources";

import { Route } from "@/routes/_authenticated/report";
import { ReportGrid, type ReportRow } from "@/features/reports/ReportGrid";
import type { Employee } from "@/lib/data";

// This file reads many source files (or runs a linter); on a busy machine that can take
// longer than the default 5 s per test.
setDefaultTimeout(30_000);

const GRID_SOURCE_PATH = path.resolve(
  process.cwd(),
  "src/features/reports/ReportGrid.tsx",
);
const HOOK_SOURCE_PATH = path.resolve(
  process.cwd(),
  "src/hooks/useWindowedRows.ts",
);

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
    const validated = (
      Route.options.validateSearch as unknown as (
        search: Record<string, unknown>,
      ) => { month: string; teamId: string; search: string }
    )({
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
    const code = readReportSources();

    // Must define row height, overscan, and visible row calculations
    expect(code).toContain("ROW_HEIGHT");
    expect(code).toContain("OVERSCAN");
    expect(code).toContain("visibleRows");
    expect(code).toContain("topSpacerHeight");
    expect(code).toContain("bottomSpacerHeight");
  });

  describe("FE-36 grid rendering (REM-072)", () => {
    const gridSource = () => fs.readFileSync(GRID_SOURCE_PATH, "utf8");
    const hookSource = () => fs.readFileSync(HOOK_SOURCE_PATH, "utf8");

    function buildRows(count: number): ReportRow[] {
      return Array.from({ length: count }, (_, i) => ({
        employee: {
          id: `emp-${i}`,
          name: `Employee ${i}`,
          email: `e${i}@example.com`,
          team_id: null,
          user_id: null,
          active: true,
        } as unknown as Employee,
        byDate: new Map(),
        summary: {
          present: 0,
          week_off: 0,
          paid_holiday: 0,
          on_duty: 0,
          comp_leave: 0,
          casual_leave: 0,
          late: 0,
          other: 0,
          payable: 0,
        },
      }));
    }

    function renderGrid(rows: ReportRow[]) {
      const days = [
        new Date(2026, 9, 1),
        new Date(2026, 9, 2),
        new Date(2026, 9, 3),
      ];
      const noop = () => {};
      const element = React.createElement(ReportGrid, {
        query: {
          data: rows,
          isPending: false,
          isError: false,
          error: null,
          refetch: noop,
        },
        rows,
        days,
        month: "2026-10",
        today: "2026-10-02",
        bulkMode: false,
        selected: new Set<string>(),
        codeById: new Map(),
        teamById: new Map(),
        isCompanyWeekOff: () => false,
        isLocked: () => false,
        canEdit: () => true,
        keyOf: (employeeId: string, date: string) => `${employeeId}|${date}`,
        selectRow: noop,
        selectColumn: noop,
        handleToggleKey: noop,
        handleOpenCell: noop,
        setDrawerEmployee: noop,
      });
      return renderToString(element);
    }

    it("renders the first rows before any scroll, using the default viewport", () => {
      const html = renderGrid(buildRows(3));

      expect(html).toContain("Employee 0");
      expect(html).toContain("Employee 1");
      expect(html).toContain("Employee 2");
      expect(html).toContain('role="gridcell"');
    });

    it("windows large lists to the default viewport before the first scroll", () => {
      const html = renderGrid(buildRows(100));

      // Default 600px viewport / 38px rows + 12 overscan renders the first 28 rows only.
      expect(html).toContain("Employee 0<");
      expect(html).toContain("Employee 27<");
      expect(html).not.toContain("Employee 28<");
      expect(html).not.toContain("Employee 99<");
    });

    it("passes a stable onFocusCell callback instead of an inline closure", () => {
      const src = gridSource();

      expect(src).toContain("const handleFocusCell = useCallback(");
      expect(src).toContain("onFocusCell={handleFocusCell}");
      expect(src).not.toMatch(/onFocusCell=\{\s*\(/);
    });

    it("coalesces scroll-driven state updates through requestAnimationFrame", () => {
      const src = hookSource();

      expect(src).toContain("requestAnimationFrame(");
      expect(src).toContain("cancelAnimationFrame(");
    });

    it("re-measures the viewport with a ResizeObserver and cleans it up", () => {
      const src = hookSource();

      expect(src).toContain("new ResizeObserver(");
      expect(src).toContain(".disconnect()");
    });
  });
});
