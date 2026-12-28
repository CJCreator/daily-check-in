/**
 * State matrix: every core screen while loading, with nothing in it, and when its data cannot be
 * read. No state may be blank, show a raw value, or claim "nothing here" when the read failed.
 */
import { expect, test, type Page } from "@playwright/test";

import {
  authenticateAs,
  mockServerFunctions,
  waitForScreen,
} from "../fixtures/playwright-fixtures";

const SCREENS = [
  { path: "/home", role: "employee" },
  { path: "/mark", role: "employee" },
  { path: "/requests", role: "employee" },
  { path: "/my-payslips", role: "employee" },
  { path: "/approvals", role: "manager" },
  { path: "/report", role: "teamLead" },
  { path: "/employees", role: "hrAdmin" },
  { path: "/payroll-runs", role: "hrAdmin" },
] as const;

// Requests that are never answered would otherwise hold the page open after the test.
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

/** What the shell itself needs; everything else belongs to the screen. */
const SHELL =
  /\/rest\/v1\/(user_roles|employees\?.*(user_id|skip_level_manager_id)=)/;

async function setUp(page: Page, role: (typeof SCREENS)[number]["role"]) {
  await page.route(/\/api\/public\/health/, (r) =>
    r.fulfill({ json: { ok: true } }),
  );
  await authenticateAs(page, role);
  await mockServerFunctions(page, {
    getAttentionStrip: null,
    listOvertimeToApprove: { items: [] },
    listUnconfirmedDays: { items: [] },
  });
}

async function expectSaneText(page: Page) {
  const text = await page.locator("main").innerText();
  expect(text.trim().length).toBeGreaterThan(20);
  expect(text).not.toMatch(
    /\bundefined\b|\bNaN\b|\[object |Invalid Date|PGRST|SQLSTATE/,
  );
  return text;
}

for (const { path, role } of SCREENS) {
  test(`${path} while loading says so`, async ({ page }) => {
    await setUp(page, role);
    const never = () => new Promise<void>(() => {});
    await page.route("**/_serverFn/**", never);
    await page.route(/supabase\.co\/rest/, (route) =>
      SHELL.test(route.request().url()) ? route.fallback() : never(),
    );
    await page.goto(path);
    await expect(
      page
        .locator(
          'main [role="status"], main [aria-busy="true"], main.animate-pulse, main .animate-pulse, [data-testid="authenticated-pending-skeleton"]',
        )
        .first(),
    ).toBeAttached();
    const text = await page.locator("main").first().innerText();
    expect(text).not.toMatch(/\bundefined\b|\bNaN\b|No .* (yet|found)/);
  });

  test(`${path} with nothing in it explains itself`, async ({ page }) => {
    await setUp(page, role);
    await page.goto(path);
    await waitForScreen(page);
    await expect(page.locator("main .animate-spin")).toHaveCount(0);
    await expectSaneText(page);
  });

  test(`${path} when the read fails says so and offers a retry`, async ({
    page,
  }) => {
    await setUp(page, role);
    await page.route("**/_serverFn/**", (r) =>
      r.fulfill({ status: 500, json: { message: "PGRST secret detail" } }),
    );
    await page.route(/supabase\.co\/rest/, (route) =>
      SHELL.test(route.request().url())
        ? route.fallback()
        : route.fulfill({
            status: 500,
            headers: { "Access-Control-Allow-Origin": "*" },
            json: { message: "PGRST secret detail", code: "XX000" },
          }),
    );
    await page.goto(path);
    await expect(
      page.getByRole("button", { name: /try again|retry|reload/i }).first(),
    ).toBeVisible({ timeout: 40_000 });
    const text = await expectSaneText(page);
    expect(text).not.toMatch(
      /All caught up|\bNo [a-z ]+ (yet|found|recorded|submitted)|\b0 (pending|people|employees)/i,
    );
  });
}
