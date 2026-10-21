import AxeBuilder from "@axe-core/playwright";

import { expect, test, waitForScreen } from "../fixtures/playwright-fixtures";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

async function scan(page: Parameters<typeof waitForScreen>[0]) {
  await page.goto("/");
  await waitForScreen(page);
  return new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
}

test.describe("Landing accessibility", () => {
  test("light theme has no detectable WCAG A/AA violations", async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: "light" });
    const results = await scan(page);
    expect(results.violations).toEqual([]);
  });

  test("dark theme has no detectable WCAG A/AA violations", async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    const results = await scan(page);
    expect(results.violations).toEqual([]);
  });

  test("mobile layout has no detectable WCAG A/AA violations", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const results = await scan(page);
    expect(results.violations).toEqual([]);
  });
});
