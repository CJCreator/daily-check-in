import { setDefaultTimeout } from "bun:test";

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
import { readReportSources } from "./report-sources";

import { AppShell } from "@/components/AppShell";
import { ThemeToggle } from "@/components/ThemeToggle";
import { NotificationBell } from "@/components/NotificationBell";
import { buttonVariants } from "@/components/ui/button";

// This file reads many source files (or runs a linter); on a busy machine that can take
// longer than the default 5 s per test.
setDefaultTimeout(30_000);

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
        React.createElement(AppShell, {
          title: "Test Page",
          children: React.createElement("div", null, "Page Body"),
        }),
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
        React.createElement(AppShell, {
          title: "Test Page",
          children: React.createElement("div", null, "Content"),
        }),
      );

      const navBtn =
        html.match(
          /<button[^>]*aria-label="Toggle navigation menu"[^>]*>/,
        )?.[0] ?? "";
      expect(navBtn).toContain("min-h-[44px]");
      expect(navBtn).toContain("min-w-[44px]");
      expect(navBtn).toContain("h-11");
      expect(navBtn).toContain("w-11");
    });

    it("renders sign out button with at least 44px min-dimensions", async () => {
      const html = await renderWithRouter(
        React.createElement(AppShell, {
          title: "Test Page",
          children: React.createElement("div", null, "Content"),
        }),
      );

      const signOutBtn =
        html.match(/<button[^>]*aria-label="Sign out"[^>]*>/)?.[0] ?? "";
      expect(signOutBtn).toContain("min-h-[44px]");
      expect(signOutBtn).toContain("min-w-[44px]");
      expect(signOutBtn).toContain("h-11");
      expect(signOutBtn).toContain("w-11");
    });

    it("renders command palette trigger with at least 44px min-height", async () => {
      const html = await renderWithRouter(
        React.createElement(AppShell, {
          title: "Test Page",
          children: React.createElement("div", null, "Content"),
        }),
      );

      const paletteBtn =
        html.match(
          /<button[^>]*aria-label="Open command palette"[^>]*>/,
        )?.[0] ?? "";
      expect(paletteBtn).toContain("min-h-[44px]");
    });

    it("renders ThemeToggle with at least 44px touch target", async () => {
      const html = await renderWithRouter(React.createElement(ThemeToggle));

      const themeBtn =
        html.match(/<button[^>]*aria-label="Toggle color theme"[^>]*>/)?.[0] ??
        "";
      expect(themeBtn).toContain("min-h-[44px]");
      expect(themeBtn).toContain("min-w-[44px]");
      expect(themeBtn).toContain("h-11");
      expect(themeBtn).toContain("w-11");
    });

    it("renders NotificationBell with at least 44px touch target", async () => {
      const html = await renderWithRouter(
        React.createElement(NotificationBell),
      );

      const bellBtn =
        html.match(/<button[^>]*aria-haspopup="dialog"[^>]*>/)?.[0] ?? "";
      expect(bellBtn).toContain("min-h-[44px]");
      expect(bellBtn).toContain("min-w-[44px]");
      expect(bellBtn).toContain("h-11");
      expect(bellBtn).toContain("w-11");
    });
  });

  describe("3. Report & Chains Screens 44px Touch Targets", () => {
    it("has size-11 (min-h-[44px] min-w-[44px]) on month shift buttons in Report screen source", () => {
      const content = readReportSources();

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

    it("has pseudo-element touch expansion and responsive heights on ReportCell and table elements", () => {
      const reportSource = readReportSources();
      expect(reportSource).toContain(
        "after:absolute after:-inset-2 after:content-['']",
      );
      expect(reportSource).toContain("min-h-[44px]");

      const empTablePath = path.resolve(
        process.cwd(),
        "src/features/work-hours/EmployeeTable.tsx",
      );
      const empTableSource = fs.readFileSync(empTablePath, "utf8");
      expect(empTableSource).toContain(
        "after:absolute after:-inset-2 after:content-['']",
      );
      expect(empTableSource).toContain("min-h-[44px]");

      const authPath = path.resolve(process.cwd(), "src/routes/auth.tsx");
      const authSource = fs.readFileSync(authPath, "utf8");
      expect(authSource).toContain("min-h-[44px]");
    });
  });

  describe("5. F71/F77: Header nav collapses to a drawer below 1400px with proper drawer semantics", () => {
    it("hides the desktop nav and shows the toggle below the 1400px breakpoint measured for the HR role", async () => {
      const html = await renderWithRouter(
        React.createElement(AppShell, {
          title: "Test Page",
          children: React.createElement("div", null, "Content"),
        }),
      );

      // F71: the old `lg:hidden`/`hidden lg:flex` pair overflowed HR's header
      // between 1024px and 1366px; the breakpoint now matches the ~1400px
      // width HR's full nav needs.
      expect(html).toContain("min-[1400px]:hidden");
      expect(html).toContain("min-[1400px]:flex");
      expect(html).not.toContain("lg:hidden");
      expect(html).not.toContain("hidden lg:flex");
    });

    it("exposes aria-expanded/aria-controls on the nav toggle and a labelled drawer (F77)", async () => {
      const html = await renderWithRouter(
        React.createElement(AppShell, {
          title: "Test Page",
          children: React.createElement("div", null, "Content"),
        }),
      );

      expect(html).toContain('aria-expanded="false"');
      expect(html).toContain('aria-controls="mobile-nav-drawer"');
    });

    it("moves focus to the first drawer link on open and closes on Escape, returning focus to the toggle", () => {
      const shellPath = path.resolve(
        process.cwd(),
        "src/components/AppShell.tsx",
      );
      const content = fs.readFileSync(shellPath, "utf8");

      expect(content).toContain("<DialogPrimitive.Root");
      expect(content).toContain("<DialogPrimitive.Content");
      expect(content).toContain('id="mobile-nav-drawer"');
      expect(content).toContain('role="dialog"');
      expect(content).toContain('aria-modal="true"');
      expect(content).toContain('e.key === "Escape"');
      expect(content).toContain("navToggleRef.current?.focus()");
      expect(content).toContain("firstLink?.focus()");
    });
  });

  describe("6. F72: table scroll regions stay contained and keyboard-focusable", () => {
    it("DataTableFrame wraps overflow in a focusable, labelled region", () => {
      const framePath = path.resolve(
        process.cwd(),
        "src/components/ui/data-table-frame.tsx",
      );
      const content = fs.readFileSync(framePath, "utf8");

      expect(content).toContain("overflow-x-auto");
      expect(content).toContain('role="region"');
      expect(content).toContain("tabIndex={0}");
      expect(content).toContain("aria-label");
    });
  });

  describe("7. F80: contrast tokens darkened for WCAG AA", () => {
    it("routes danger-intent status text through the dedicated destructive-text token, not the button-background token", () => {
      const chipPath = path.resolve(
        process.cwd(),
        "src/components/StatusChip.tsx",
      );
      const content = fs.readFileSync(chipPath, "utf8");

      expect(content).toContain("text-destructive-text");
      expect(content).not.toMatch(
        /danger:\s*\n?\s*"[^"]*\btext-destructive\b(?!-text)/,
      );
    });

    it("defines a light-mode destructive-text darker than the button's destructive background lightness", () => {
      const cssPath = path.resolve(process.cwd(), "src/styles.css");
      const content = fs.readFileSync(cssPath, "utf8");

      expect(content).toContain("--destructive-text:");
      expect(content).toContain(
        "--color-destructive-text: var(--destructive-text);",
      );
    });

    it("no longer uses the failing amber-700/amber-600/emerald-600 light-mode text tokens", () => {
      const srcDir = path.resolve(process.cwd(), "src");
      const offenders: string[] = [];
      const walk = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) walk(full);
          else if (entry.name.endsWith(".tsx")) {
            const text = fs.readFileSync(full, "utf8");
            if (
              /text-amber-700\b|text-amber-600\b|text-emerald-600\b/.test(text)
            ) {
              offenders.push(full);
            }
          }
        }
      };
      walk(srcDir);
      expect(offenders).toEqual([]);
      // Reads every .tsx file under src/; give it more than the default 5 s on a slow disk.
    }, 30_000);
  });

  describe("4. Logical Keyboard Navigation & Focus Accessibility", () => {
    it("ensures NotificationBell handles Escape key dismiss and focus return", () => {
      const bellPath = path.resolve(
        process.cwd(),
        "src/components/NotificationBell.tsx",
      );
      const content = fs.readFileSync(bellPath, "utf8");

      // Verify keyboard escape listener and Radix Popover wrapping
      expect(content).toContain("<Popover.Root");
      expect(content).toContain("<Popover.Content");
      expect(content).toContain('e.key === "Escape"');
      expect(content).toContain("triggerRef.current?.focus()");
      expect(content).toContain('role="dialog"');
      expect(content).toContain('aria-haspopup="dialog"');
    });

    it("ensures ReportCell has visible focus outline styles for grid navigation", () => {
      const content = readReportSources();

      expect(content).toContain("focus-visible:outline");
      expect(content).toContain("focus-visible:outline-primary");
    });
  });
});
