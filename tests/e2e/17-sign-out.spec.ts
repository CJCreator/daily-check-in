import { authenticateAs, expect, test } from "../fixtures/playwright-fixtures";
import { AUTH_FIXTURES } from "../fixtures/auth-fixtures";
import type { Page } from "@playwright/test";

const employee = AUTH_FIXTURES.employee;

const storedSession = (page: Page) =>
  page.evaluate(() =>
    Object.keys(window.localStorage).some((k) => k.endsWith("-auth-token")),
  );

/** Records the scope of every sign-out request, and drops the request like a dead connection. */
async function recordSignOuts(page: Page) {
  const scopes: string[] = [];
  await page.route(/\/auth\/v1\/logout/, async (route) => {
    const request = route.request();
    if (request.method() !== "OPTIONS")
      scopes.push(new URL(request.url()).searchParams.get("scope") ?? "");
    await route.abort("internetdisconnected");
  });
  return scopes;
}

test.describe("E2E Flow 17: signing out", () => {
  test.use({
    expectedBrowserErrors: {
      patterns: [/ERR_INTERNET_DISCONNECTED/, /Failed to fetch/],
    },
  });

  test("signing out with no connection still signs this device out, and only this device", async ({
    page,
  }) => {
    await authenticateAs(page, "employee");
    const scopes = await recordSignOuts(page);
    await page.goto("/home");
    await page.getByRole("button", { name: "Sign out", exact: true }).click();

    await expect(page).toHaveURL(/\/auth/);
    expect(await storedSession(page)).toBe(false);
    expect([...new Set(scopes)]).toEqual(["local"]);
  });

  test("Sign out everywhere ends the other sessions, then this one", async ({
    page,
  }) => {
    await authenticateAs(page, "employee");
    const scopes: string[] = [];
    await page.route(/\/auth\/v1\/logout/, async (route) => {
      const request = route.request();
      if (request.method() !== "OPTIONS")
        scopes.push(new URL(request.url()).searchParams.get("scope") ?? "");
      await route.fulfill({
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Headers": "*",
          "Access-Control-Allow-Methods": "*",
        },
      });
    });
    await page.goto("/home");
    await page.getByRole("button", { name: "Sign out everywhere" }).click();

    await expect(page).toHaveURL(/\/auth/);
    expect(scopes).toEqual(["others", "local"]);
  });

  test("a session left idle past its limit is ended when the app is opened again", async ({
    page,
  }) => {
    await authenticateAs(page, "employee");
    const scopes = await recordSignOuts(page);
    await page.addInitScript((userId) => {
      window.localStorage.setItem(
        `app:last-activity:${userId}`,
        String(Date.now() - 9 * 60 * 60 * 1000),
      );
    }, employee.userId);
    await page.goto("/home");

    // The first load compiles the route, so allow for more than the default wait.
    await expect(page).toHaveURL(/\/auth/, { timeout: 60_000 });
    expect(await storedSession(page)).toBe(false);
    expect([...new Set(scopes)]).toEqual(["local"]);
  });

  const cors = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "*",
    "Access-Control-Allow-Methods": "*",
  };
  const okSignOut = (page: Page) =>
    page
      .context()
      .route(/\/auth\/v1\/logout/, (route) =>
        route.fulfill({ status: 204, headers: cors }),
      );
  const idleFor = (page: Page, userId: string, ms: number) =>
    page.addInitScript(
      ([id, age]) =>
        window.localStorage.setItem(
          `app:last-activity:${id}`,
          String(Date.now() - Number(age)),
        ),
      [userId, String(ms)],
    );
  const OVERNIGHT = 16 * 60 * 60 * 1000;

  test("a second tab stops showing pay once the first tab signs out", async ({
    page,
    context,
  }) => {
    await authenticateAs(page, "employee");
    await okSignOut(page);
    await context.route(/\/rest\/v1\/payslips/, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { ...cors, "content-range": "0-0/1" },
        body: JSON.stringify(
          route.request().headers()["authorization"]?.includes(employee.token)
            ? [
                {
                  id: "ps-1",
                  employee_id: employee.employeeId,
                  payroll_run_id: "r1",
                  period_start: "2026-11-01",
                  period_end: "2026-11-30",
                  payable_days: 30,
                  gross_pay: 60000,
                  deductions: 5679,
                  net_pay: 54321,
                  breakdown: {},
                  payroll_runs: { status: "published" },
                },
              ]
            : [],
        ),
      }),
    );
    await page.goto("/my-payslips");
    await expect(page.getByText(/54,321/).first()).toBeVisible({
      timeout: 60_000,
    });
    const second = await context.newPage();
    await second.goto("/my-payslips");
    await expect(second.getByText(/54,321/).first()).toBeVisible();

    await page.getByRole("button", { name: "Sign out", exact: true }).click();

    await expect(second.getByText(/54,321/)).toHaveCount(0);
  });

  for (const [name, path, role] of [
    ["choosing a password", "/set-password", "employee"],
    ["the two-step page", "/mfa", "hrAdmin"],
  ] as const)
    test(`an overnight session is ended before ${name}`, async ({ page }) => {
      await authenticateAs(page, role);
      await okSignOut(page);
      await idleFor(page, AUTH_FIXTURES[role].userId, OVERNIGHT);
      await page.goto(path);

      await expect(page).toHaveURL(/\/auth/, { timeout: 60_000 });
      expect(await storedSession(page)).toBe(false);
    });

  test("a session just opened from an email link is kept on a device with an old stamp", async ({
    page,
  }) => {
    await authenticateAs(page, "employee");
    const [header, payload, signature] = employee.token.split(".");
    const claims = JSON.parse(Buffer.from(payload!, "base64url").toString());
    claims.amr = [{ method: "otp", timestamp: Math.floor(Date.now() / 1000) }];
    const fresh = `${header}.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.${signature}`;
    await page.addInitScript((token) => {
      const key = Object.keys(window.localStorage).find((k) =>
        k.endsWith("-auth-token"),
      )!;
      const stored = JSON.parse(window.localStorage.getItem(key)!);
      stored.access_token = token;
      window.localStorage.setItem(key, JSON.stringify(stored));
    }, fresh);
    await idleFor(page, employee.userId, OVERNIGHT);
    await page.goto("/set-password#type=recovery");

    await expect(page.getByLabel("New password")).toBeVisible({
      timeout: 60_000,
    });
    await expect(page).toHaveURL(/set-password/);
    expect(await storedSession(page)).toBe(true);
  });

  test("a stamp from a clock that ran ahead still lets the idle limit apply", async ({
    page,
  }) => {
    await page.clock.install();
    await authenticateAs(page, "employee");
    await okSignOut(page);
    await idleFor(page, employee.userId, -48 * 60 * 60 * 1000);
    await page.goto("/home");
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible({
      timeout: 60_000,
    });

    await page.clock.fastForward(9 * 60 * 60 * 1000);

    await expect(page).toHaveURL(/\/auth/);
  });

  test("someone given the HR role while signed in is sent to set up two-step", async ({
    page,
  }) => {
    await page.clock.install();
    await authenticateAs(page, "employee");
    await page.goto("/home");
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible({
      timeout: 60_000,
    });
    await page.context().route(/\/rest\/v1\/user_roles/, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: cors,
        body: '[{"role":"employee"},{"role":"hr_admin"}]',
      }),
    );
    await page.clock.fastForward(65_000);

    await page
      .getByRole("link", { name: /requests/i })
      .first()
      .click();

    await expect(page).toHaveURL(/\/mfa/);
  });
});
