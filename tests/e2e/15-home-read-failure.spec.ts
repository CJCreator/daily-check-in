import { authenticateAs, expect, test } from "../fixtures/playwright-fixtures";

test("Home still offers check-in when its combined read fails", async ({
  page,
}) => {
  await authenticateAs(page, "employee");
  let failed = 0;
  await page.route("**/rest/v1/rpc/home_bootstrap*", (route) => {
    failed += 1;
    return route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ code: "57014", message: "statement timeout" }),
    });
  });
  await page.goto("/home");
  await expect(
    page
      .getByRole("region", { name: "Me", exact: true })
      .getByRole("button", { name: /start day|check in/i })
      .first(),
  ).toBeVisible();
  expect(failed).toBeGreaterThan(0);
});
