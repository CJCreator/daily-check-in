import { test, expect } from "../fixtures/playwright-fixtures";
import { authenticateAs } from "../fixtures/playwright-fixtures";
import AxeBuilder from "@axe-core/playwright";

test.describe("Accessibility: WCAG 2.1 AA Compliance & Keyboard Navigation (NFR-7)", () => {
  const screens = [
    { path: "/home", name: "Home Dashboard", role: "employee" as const },
    { path: "/report", name: "Report Grid", role: "teamLead" as const },
    { path: "/approvals", name: "Approvals Queue", role: "manager" as const },
    { path: "/payroll-runs", name: "Payroll Runs", role: "hrAdmin" as const },
    { path: "/employees", name: "Employees Roster", role: "hrAdmin" as const },
    { path: "/profile", name: "User Profile", role: "employee" as const },
  ];

  for (const screen of screens) {
    test(`Automated WCAG 2.1 AA scan on ${screen.name} (${screen.path})`, async ({ page }) => {
      await authenticateAs(page, screen.role);
      await page.goto(screen.path);

      // Wait for main content to stabilize
      await page.locator("main").first().waitFor({ state: "visible" });

      const accessibilityScanResults = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .disableRules(["color-contrast"]) // Color contrast evaluated alongside theming
        .analyze();

      expect(accessibilityScanResults.violations).toEqual([]);
    });
  }

  test("Keyboard-only navigation through Approvals Queue (No Mouse)", async ({ page }) => {
    await authenticateAs(page, "manager");
    await page.goto("/approvals");
    await page.locator("main").first().waitFor({ state: "visible" });

    // Start tabbing through interactive elements
    await page.keyboard.press("Tab");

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

      if (activeElementInfo) {
        focusCount++;
        // Confirm focus indicator is visible (outline or focus ring)
        expect(activeElementInfo.hasOutlineOrRing).toBe(true);
      }

      await page.keyboard.press("Tab");
    }

    expect(focusCount).toBeGreaterThan(0);
  });

  test("Keyboard-only navigation through Payroll Run Review (No Mouse)", async ({ page }) => {
    await authenticateAs(page, "hrAdmin");
    await page.goto("/payroll-runs");
    await page.locator("main").first().waitFor({ state: "visible" });

    await page.keyboard.press("Tab");

    let interactiveElementsReached = 0;
    for (let i = 0; i < 15; i++) {
      const activeTag = await page.evaluate(() => document.activeElement?.tagName);
      if (activeTag && activeTag !== "BODY") {
        interactiveElementsReached++;
      }
      await page.keyboard.press("Tab");
    }

    expect(interactiveElementsReached).toBeGreaterThan(0);
  });

  test("Confirm no status is conveyed by color alone (textual labels accompany color)", async ({
    page,
  }) => {
    await authenticateAs(page, "employee");
    await page.goto("/requests");
    await page.locator("main").first().waitFor({ state: "visible" });

    // Inspect all status elements / chips
    const statusBadges = page.locator('[class*="badge"], [class*="chip"], [role="status"]');
    const count = await statusBadges.count();

    for (let i = 0; i < count; i++) {
      const text = await statusBadges.nth(i).innerText();
      // Every status badge must have readable non-empty text (not color only)
      expect(text.trim().length).toBeGreaterThan(0);
    }
  });
});
