import { test, expect } from "../fixtures/playwright-fixtures";
import { authenticateAs, waitForScreen } from "../fixtures/playwright-fixtures";
import AxeBuilder from "@axe-core/playwright";

test.describe("Accessibility: WCAG 2.1 AA Compliance & Keyboard Navigation (NFR-7, F31)", () => {
  const screens = [
    // Employee accessible routes
    {
      path: "/home",
      name: "Employee Home Dashboard",
      role: "employee" as const,
    },
    {
      path: "/mark",
      name: "Employee Mark Attendance",
      role: "employee" as const,
    },
    {
      path: "/requests",
      name: "Employee Leave Requests",
      role: "employee" as const,
    },
    {
      path: "/my-payslips",
      name: "Employee My Payslips",
      role: "employee" as const,
    },
    {
      path: "/profile",
      name: "Employee User Profile",
      role: "employee" as const,
    },

    // Team Lead accessible routes
    { path: "/home", name: "Team Lead Home", role: "teamLead" as const },
    {
      path: "/report",
      name: "Team Lead Report Grid",
      role: "teamLead" as const,
    },
    {
      path: "/approvals",
      name: "Team Lead Approvals Queue",
      role: "teamLead" as const,
    },

    // Manager accessible routes
    { path: "/home", name: "Manager Home Dashboard", role: "manager" as const },
    {
      path: "/approvals",
      name: "Manager Approvals Queue",
      role: "manager" as const,
    },
    {
      path: "/report",
      name: "Manager Department Report",
      role: "manager" as const,
    },

    // HR Admin accessible routes
    { path: "/home", name: "HR Admin Cockpit", role: "hrAdmin" as const },
    {
      path: "/employees",
      name: "HR Admin Employees Roster",
      role: "hrAdmin" as const,
    },
    {
      path: "/codes",
      name: "HR Admin Attendance Codes",
      role: "hrAdmin" as const,
    },
    {
      path: "/payroll-runs",
      name: "HR Admin Payroll Runs",
      role: "hrAdmin" as const,
    },
    {
      path: "/salary-rules",
      name: "HR Admin Salary Rules",
      role: "hrAdmin" as const,
    },
    {
      path: "/holidays",
      name: "HR Admin Company Holidays",
      role: "hrAdmin" as const,
    },
    {
      path: "/employees/bulk-upload",
      name: "HR Admin Bulk Onboarding",
      role: "hrAdmin" as const,
    },
    {
      path: "/employees/offboarding",
      name: "HR Admin Offboarding",
      role: "hrAdmin" as const,
    },
    {
      path: "/chains",
      name: "HR Admin Approval Chains",
      role: "hrAdmin" as const,
    },
    {
      path: "/work-hours",
      name: "HR Admin Work Hours",
      role: "hrAdmin" as const,
    },
    {
      path: "/system-health",
      name: "HR Admin System Health",
      role: "hrAdmin" as const,
    },
    {
      path: "/settings/organization",
      name: "HR Admin Organization Settings",
      role: "hrAdmin" as const,
    },
    {
      path: "/onboard",
      name: "HR Admin Onboard Employee",
      role: "hrAdmin" as const,
    },

    // Added by the audit (PAY-33)
    {
      path: "/tax-declaration",
      name: "Employee Tax Declaration",
      role: "employee" as const,
    },
    {
      path: "/reimbursements",
      name: "Employee Reimbursements",
      role: "employee" as const,
    },
    {
      path: "/notifications",
      name: "Employee Notifications",
      role: "employee" as const,
    },
    {
      path: "/mfa",
      name: "Employee Two-step Sign-in",
      role: "employee" as const,
    },
    {
      path: "/set-password",
      name: "Employee Set Password",
      role: "employee" as const,
    },
    {
      path: "/balances-import",
      name: "HR Admin Leave Balances Import",
      role: "hrAdmin" as const,
    },
    {
      path: "/pilot-reconciliation",
      name: "HR Admin Pilot Reconciliation",
      role: "hrAdmin" as const,
    },
    {
      path: "/documents",
      name: "HR Admin Documents",
      role: "hrAdmin" as const,
    },
    { path: "/letters", name: "HR Admin Letters", role: "hrAdmin" as const },
    { path: "/assets", name: "HR Admin Assets", role: "hrAdmin" as const },
    { path: "/settings", name: "HR Admin Settings", role: "hrAdmin" as const },
  ];

  for (const screen of screens) {
    test(`Automated WCAG 2.1 AA scan on ${screen.name} (${screen.path}) with contrast enabled`, async ({
      page,
    }) => {
      await authenticateAs(page, screen.role);
      await page.goto(screen.path);

      // Wait for the screen itself. The loading skeleton also has a <main>, so waiting for "main"
      // alone lets axe scan the placeholder instead of the page.
      await waitForScreen(page);

      const accessibilityScanResults = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        // color-contrast is fully enabled per F31 requirement
        .analyze();

      // Filter to serious and critical accessibility barriers
      const severeViolations = accessibilityScanResults.violations.filter(
        (v) => v.impact === "serious" || v.impact === "critical",
      );

      expect(severeViolations).toEqual([]);
    });
  }

  test("Keyboard-only navigation through Approvals Queue (No Mouse)", async ({
    page,
  }) => {
    await authenticateAs(page, "manager");
    await page.goto("/approvals");
    await waitForScreen(page);

    // The first stop for a keyboard user must be the skip link, and it must be visible when focused.
    await page.keyboard.press("Tab");
    const skipLink = page.getByRole("link", { name: "Skip to main content" });
    await expect(skipLink).toBeFocused();
    await expect(skipLink).toBeVisible();

    let focusCount = 0;
    const maxTabs = 20;

    for (let i = 0; i < maxTabs; i++) {
      const activeElementInfo = await page.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return null;
        const style = window.getComputedStyle(el);
        return {
          tagName: el.tagName,
          hasOutlineOrRing:
            style.outlineStyle !== "none" ||
            style.boxShadow.includes("ring") ||
            style.boxShadow !== "none",
        };
      });

      if (activeElementInfo && activeElementInfo.hasOutlineOrRing) {
        focusCount++;
      }
      await page.keyboard.press("Tab");
    }

    expect(focusCount).toBeGreaterThanOrEqual(1);
  });
});

/**
 * The design audit (P1-P3) worried that status colours and dashboard tints fail contrast in dark
 * mode. Light mode is scanned above; this scans the busiest screens with the dark theme on.
 */
test.describe("Accessibility: dark theme (WCAG 2.1 AA colour contrast)", () => {
  const screens = [
    { path: "/home", name: "Employee Home", role: "employee" as const },
    { path: "/requests", name: "Employee Requests", role: "employee" as const },
    { path: "/approvals", name: "Manager Approvals", role: "manager" as const },
    { path: "/report", name: "Team Lead Report", role: "teamLead" as const },
    {
      path: "/payroll-runs",
      name: "HR Payroll Runs",
      role: "hrAdmin" as const,
    },
    { path: "/work-hours", name: "HR Work Hours", role: "hrAdmin" as const },
    {
      path: "/system-health",
      name: "HR System Health",
      role: "hrAdmin" as const,
    },
    {
      path: "/employees/offboarding",
      name: "HR Offboarding",
      role: "hrAdmin" as const,
    },
  ];

  for (const screen of screens) {
    test(`${screen.name} (${screen.path}) has no serious or critical violations in dark mode`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: "dark" });
      await page.addInitScript(() => localStorage.setItem("theme", "dark"));
      await authenticateAs(page, screen.role);
      await page.goto(screen.path);
      await waitForScreen(page);
      // Prove the dark theme is what is being scanned.
      await expect(page.locator("html")).toHaveClass("dark");

      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      const severe = results.violations.filter(
        (v) => v.impact === "serious" || v.impact === "critical",
      );
      expect(severe).toEqual([]);
    });
  }
});
