import { authenticateAs, expect, test } from "../fixtures/playwright-fixtures";

test.use({
  expectedBrowserErrors: { patterns: [/status of 500/, /statement timeout/] },
});

test("Home still offers check-in when its combined read fails", async ({
  page,
}) => {
  await authenticateAs(page, "employee");
  await page.route("**/rest/v1/rpc/home_bootstrap*", (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ code: "57014", message: "statement timeout" }),
    }),
  );
  // Home can show for a moment before the read starts, so look only after the failure is handled.
  const failureHandled = page.waitForEvent("console", (message) =>
    message.text().includes("statement timeout"),
  );
  await page.goto("/home");
  await failureHandled;
  const me = page.getByRole("region", { name: "Me", exact: true });
  await expect(me.getByText("Loading your day…")).toHaveCount(0);
  await expect(
    me.getByRole("button", { name: /start day|check in/i }).first(),
  ).toBeVisible();
});
