import { authenticateAs, expect, test } from "../fixtures/playwright-fixtures";

test.describe("E2E Flow 18: a brief connection failure", () => {
  test.use({
    expectedBrowserErrors: {
      patterns: [
        /ERR_INTERNET_DISCONNECTED/,
        /Failed to fetch/,
        /Could not reach CheckInDaily/,
        /AuthRetryableFetchError/,
      ],
    },
  });

  test("shows a retry screen instead of the sign-in form, and recovers", async ({
    page,
  }) => {
    await authenticateAs(page, "employee");
    let offline = true;
    await page.route(/\/auth\/v1\/user/, (route) =>
      offline ? route.abort("internetdisconnected") : route.fallback(),
    );
    await page.goto("/home");

    await expect(
      page.getByText(/check your internet connection/i),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/home/);

    offline = false;
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    await expect(
      page.getByText(/check your internet connection/i),
    ).toBeHidden();
    await expect(page).toHaveURL(/\/home/);
  });
});
