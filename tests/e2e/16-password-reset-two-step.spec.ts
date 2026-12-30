import { authenticateAs, expect, test } from "../fixtures/playwright-fixtures";
import { AUTH_FIXTURES } from "../fixtures/auth-fixtures";
import type { Page } from "@playwright/test";

const factor = {
  id: "factor-1",
  factor_type: "totp",
  status: "verified",
  friendly_name: "Authenticator app",
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

/** An account with two-step on, signed in by a reset link. Returns the calls that change things. */
async function twoStepAccount(page: Page, failedLookups = 0) {
  await authenticateAs(page, "employee");
  const session = AUTH_FIXTURES.employee;
  const user = {
    id: session.userId,
    email: session.email,
    role: "authenticated",
    aud: "authenticated",
    factors: [factor],
  };
  const calls: string[] = [];
  let failures = failedLookups;
  await page.addInitScript((factors) => {
    const key = Object.keys(window.localStorage).find((k) =>
      k.endsWith("-auth-token"),
    );
    if (!key) return;
    const stored = JSON.parse(window.localStorage.getItem(key)!);
    stored.user.factors = factors;
    window.localStorage.setItem(key, JSON.stringify(stored));
  }, user.factors);
  const json = (body: object) => ({
    status: 200,
    contentType: "application/json",
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "*",
      "Access-Control-Allow-Headers": "*",
    },
    body: JSON.stringify(body),
  });
  await page.route(/\/auth\/v1\/(user|factors)/, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === "OPTIONS") return route.fulfill(json({}));
    if (request.method() === "PUT") calls.push("save password");
    if (path.endsWith("/challenge"))
      return route.fulfill(
        json({ id: "challenge-1", type: "totp", expires_at: 9999999999 }),
      );
    if (path.endsWith("/verify")) {
      calls.push(`check code ${request.postDataJSON().code}`);
      return route.fulfill(
        json({
          access_token: AUTH_FIXTURES.hrAdmin.token,
          token_type: "bearer",
          expires_in: 3600,
          refresh_token: "mock-refresh-token",
          user,
        }),
      );
    }
    if (path.endsWith("/user") && failures-- > 0)
      return route.fulfill({
        ...json({ message: "unavailable" }),
        status: 500,
      });
    return route.fulfill(json(user));
  });

  return calls;
}

test.describe("E2E Flow 16: password reset with two-step sign-in", () => {
  test("asks for the code and checks it before saving the password", async ({
    page,
  }) => {
    const calls = await twoStepAccount(page);

    await page.goto("/set-password#type=recovery");
    await page.getByLabel("New password").fill("Str0ng!Pass");
    await page.getByLabel("Confirm password").fill("Str0ng!Pass");
    await expect(page.getByText(/Lost your authenticator app/)).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Use a backup code" }),
    ).toBeVisible();
    await page.getByLabel(/6-digit code/).fill("123456");
    await page.getByRole("button", { name: "Save password" }).click();

    await expect
      .poll(() => calls)
      .toEqual(["check code 123456", "save password"]);
  });

  test("the code entered on the reset route returns to choosing a password", async ({
    page,
  }) => {
    await twoStepAccount(page);
    await page.goto("/mfa?reset=true");
    await page.getByLabel(/6-digit code/).fill("123456");
    await page.getByRole("button", { name: "Continue" }).click();

    await expect(page).toHaveURL(/set-password/);
  });

  test.describe("when the two-step check fails", () => {
    test.use({ expectedBrowserErrors: { patterns: [/status of 500/] } });

    test("it says so and can be tried again", async ({ page }) => {
      await twoStepAccount(page, 1);
      await page.goto("/set-password#type=recovery");
      await page
        .getByRole("button", { name: "Try again" })
        .click({ timeout: 60_000 });

      await expect(page.getByLabel(/6-digit code/)).toBeVisible();
    });
  });
});
