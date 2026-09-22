import { describe, it, expect, beforeEach } from "bun:test";
import React from "react";
import { renderToString } from "react-dom/server";
import {
  createMemoryHistory,
  createRouter,
  createRootRoute,
  RouterProvider,
} from "@tanstack/react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import fs from "fs";
import path from "path";

import { AppShell } from "@/components/AppShell";
import { ThemeToggle } from "@/components/ThemeToggle";
import { NotificationBell } from "@/components/NotificationBell";
import { buttonVariants } from "@/components/ui/button";

describe("Accessibility: Touch Targets (44px+) & Keyboard Navigation Order", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    queryClient.setQueryData(["me"], {
      userId: "u-1",
      email: "user@example.com",
      roles: ["hr_admin", "manager"],
      employee: {
        id: "emp-1",
        name: "Admin User",
        email: "user@example.com",
        active: true,
      },
    });
    queryClient.setQueryData(
      ["notifications"],
      [
        {
          id: "n-1",
          user_id: "u-1",
          type: "leave_submitted",
          message: "New leave request",
          read_at: null,
          created_at: new Date().toISOString(),
        },
      ],
    );
  });

  async function renderWithRouter(node: React.ReactNode) {
    const rootRoute = createRootRoute({
      component: () =>
        React.createElement(QueryClientProvider, { client: queryClient }, node),
    });
    const router = createRouter({
      routeTree: rootRoute,
      history: createMemoryHistory({ initialEntries: ["/home"] }),
    });
    await router.load();
    return renderToString(React.createElement(RouterProvider, { router }));
  }

  describe("1. Visible Skip Link & Main Content Target", () => {
    it("renders a visible skip link pointing to #main-content in AppShell", async () => {
      const html = await renderWithRouter(
        React.createElement(
          AppShell,
          { title: "Test Page" },
          React.createElement("div", null, "Page Body"),
        ),
      );

      // Check skip link presence and attributes
      expect(html).toContain('href="#main-content"');
      expect(html).toContain("Skip to main content");
      expect(html).toContain("sr-only");
      expect(html).toContain("focus:not-sr-only");
      expect(html).toContain("focus:fixed");

      // Check main element landmark and tabIndex
      expect(html).toContain('id="main-content"');
      expect(html).toContain('tabindex="-1"');
    });
  });

  describe("2. Header 44px+ Touch Targets", () => {
    it("renders mobile menu toggle button with at least 44px min-dimensions", async () => {
      const html = await renderWithRouter(
        React.createElement(
          AppShell,
          { title: "Test Page" },
          React.createElement("div", null, "Content"),
        ),
      );

      expect(html).toContain('aria-label="Toggle navigation menu"');
      expect(html).toContain("min-h-[44px]");
      expect(html).toContain("min-w-[44px]");
      expect(html).toContain("h-11");
      expect(html).toContain("w-11");
    });

    it("renders sign out button with at least 44px min-dimensions", async () => {
      const html = await renderWithRouter(
        React.createElement(
          AppShell,
          { title: "Test Page" },
          React.createElement("div", null, "Content"),
        ),
      );

      expect(html).toContain('aria-label="Sign out"');
      expect(html).toContain("min-h-[44px]");
      expect(html).toContain("min-w-[44px]");
      expect(html).toContain("h-11");
      expect(html).toContain("w-11");
    });

    it("renders ThemeToggle with at least 44px touch target", async () => {
      const html = await renderWithRouter(React.createElement(ThemeToggle));

      expect(html).toContain('aria-label="Toggle color theme"');
      expect(html).toContain("min-h-[44px]");
      expect(html).toContain("min-w-[44px]");
      expect(html).toContain("h-11");
      expect(html).toContain("w-11");
    });

    it("renders NotificationBell with at least 44px touch target", async () => {
      const html = await renderWithRouter(
        React.createElement(NotificationBell),
      );

      expect(html).toContain('aria-haspopup="dialog"');
      expect(html).toContain("min-h-[44px]");
      expect(html).toContain("min-w-[44px]");
      expect(html).toContain("h-11");
      expect(html).toContain("w-11");
    });
  });

  describe("3. Report & Chains Screens 44px Touch Targets", () => {
    it("has size-11 (min-h-[44px] min-w-[44px]) on month shift buttons in Report screen source", () => {
      const reportPath = path.resolve(
        process.cwd(),
        "src/routes/_authenticated/report.tsx",
      );
      const content = fs.readFileSync(reportPath, "utf8");

      // Verify previous month and next month buttons have at least 44px
      expect(content).toContain('aria-label="Previous month"');
      expect(content).toContain('aria-label="Next month"');
      expect(content).toContain(
        'className="size-11 min-h-[44px] min-w-[44px]"',
      );
    });

    it("has min-h-[44px] min-w-[44px] on icon action buttons in Chains screen source", () => {
      const chainsPath = path.resolve(
        process.cwd(),
        "src/routes/_authenticated/chains.tsx",
      );
      const content = fs.readFileSync(chainsPath, "utf8");

      // Verify remove route and remove stage buttons have at least 44px
      expect(content).toContain('aria-label="Remove team route"');
      expect(content).toContain('aria-label="Remove stage"');
      expect(content).toContain(
        'className="ml-1 size-11 min-h-[44px] min-w-[44px]"',
      );
      expect(content).toContain(
        'className="mb-0.5 size-11 min-h-[44px] min-w-[44px]"',
      );
    });

    it("ensures default buttonVariants icon size is at least 44px", () => {
      const iconClass = buttonVariants({ size: "icon" });
      expect(iconClass).toContain("min-h-[44px]");
      expect(iconClass).toContain("min-w-[44px]");
      expect(iconClass).toContain("h-11");
      expect(iconClass).toContain("w-11");
    });
  });

  describe("4. Logical Keyboard Navigation & Focus Accessibility", () => {
    it("ensures NotificationBell handles Escape key dismiss and focus return", () => {
      const bellPath = path.resolve(
        process.cwd(),
        "src/components/NotificationBell.tsx",
      );
      const content = fs.readFileSync(bellPath, "utf8");

      // Verify keyboard escape listener
      expect(content).toContain('e.key === "Escape"');
      expect(content).toContain("triggerRef.current?.focus()");
      expect(content).toContain('role="dialog"');
      expect(content).toContain('aria-haspopup="dialog"');
    });

    it("ensures ReportCell has visible focus outline styles for grid navigation", () => {
      const reportPath = path.resolve(
        process.cwd(),
        "src/routes/_authenticated/report.tsx",
      );
      const content = fs.readFileSync(reportPath, "utf8");

      expect(content).toContain("focus-visible:outline");
      expect(content).toContain("focus-visible:outline-primary");
    });
  });
});
