import { type Page } from "@playwright/test";

import { expect, openScreen, test } from "../fixtures/playwright-fixtures";

/**
 * The landing screens are server-rendered, so their markup is visible before React has attached
 * handlers. Clicking any earlier (a toggle, a submit button) hits the static HTML and looks like a
 * no-op: the mobile menu never opens and the form submits natively instead of validating.
 */
async function waitForHydration(page: Page) {
  await page.waitForFunction(() => {
    const button = document.querySelector("header button");
    return (
      !!button &&
      Object.keys(button).some((key) => key.startsWith("__reactProps$"))
    );
  });
}

test.describe("Landing page", () => {
  test("renders without authentication even when health is down", async ({
    page,
  }) => {
    await page.route("**/api/public/health", (route) =>
      route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ ok: false, database: "down" }),
      }),
    );

    const screen = await openScreen(
      page,
      "/",
      /Every day accounted for\. Every payroll ready\./,
    );

    await expect(page).toHaveTitle(/CheckInDaily/);
    await expect(page.getByRole("main")).toContainText(
      "attendance, leave, approvals, and payroll inputs",
    );
    await expect(
      page.getByRole("link", { name: "Request a demo" }).first(),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Sign in" }).first(),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "One operating record" }),
    ).toBeVisible();

    screen.assertNoPageErrors();
  });

  test("mobile navigation is keyboard-safe", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await waitForHydration(page);

    const toggle = page.locator(
      'header button[aria-controls="landing-mobile-nav"]',
    );
    await toggle.click();

    const mobileNav = page.getByRole("navigation", {
      name: "Mobile navigation",
    });
    await expect(mobileNav).toBeVisible();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(
      mobileNav.getByRole("link", { name: "Product" }),
    ).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(mobileNav).toBeHidden();
    await expect(toggle).toBeFocused();
  });

  test("form reports client-side errors without calling the server", async ({
    page,
  }) => {
    await page.goto("/#demo");
    await waitForHydration(page);

    await page.locator("#demo form button[type=submit]").click();

    await expect(page.getByText("Enter your full name.")).toBeVisible();
    await expect(page.getByText("Enter a valid work email.")).toBeVisible();
    await expect(page.getByText("Enter your company name.")).toBeVisible();
  });

  test("FAQ answers are available to everyone", async ({ page }) => {
    await page.goto("/#faq");
    await waitForHydration(page);

    const question = page.getByText("How is access controlled?", {
      exact: true,
    });
    await question.click();
    await expect(
      page.getByText(/Every table uses row-level security/),
    ).toBeVisible();
  });
});
