import { expect, type Page } from "@playwright/test";

/** The phone width every spec in this folder runs at (set by the "mobile" project). */
export const PHONE_WIDTH = 360;

/**
 * The page must not scroll sideways: nothing may be cut off at the right edge. A table is allowed
 * to scroll inside its own wrapper, but the page itself must fit.
 */
export async function expectNoSidewaysScroll(page: Page) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(clientWidth).toBeLessThanOrEqual(PHONE_WIDTH);
  expect(
    scrollWidth,
    `page is ${scrollWidth}px wide on a ${clientWidth}px screen`,
  ).toBeLessThanOrEqual(clientWidth);
}

/** A tap target should be at least 24x24 CSS px (WCAG 2.2 AA minimum). */
export async function expectTappable(
  locator: ReturnType<Page["getByRole"]>,
) {
  await expect(locator).toBeVisible();
  const box = await locator.boundingBox();
  expect(box, "control has no box on screen").not.toBeNull();
  expect(box!.width).toBeGreaterThanOrEqual(24);
  expect(box!.height).toBeGreaterThanOrEqual(24);
}
