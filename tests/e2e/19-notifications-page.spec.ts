import {
  authenticateAs,
  expect,
  mockServerFunctions,
  test,
  waitForScreen,
} from "../fixtures/playwright-fixtures";

for (const role of ["employee", "hrAdmin"] as const) {
  test(`${role} opens the notifications page from a link and from the bell`, async ({
    page,
  }) => {
    await authenticateAs(page, role);
    await mockServerFunctions(page);

    await page.goto("/notifications");
    await waitForScreen(page);
    await expect(page).toHaveURL(/\/notifications$/);

    await page.goto("/profile");
    await waitForScreen(page);
    await page
      .getByRole("banner")
      .getByRole("button", { name: /notifications/i })
      .click();
    await page.getByRole("link", { name: /see all notifications/i }).click();
    await expect(page).toHaveURL(/\/notifications$/);
    await waitForScreen(page);
    await expect(
      page.getByRole("heading", { name: "Notifications", level: 1 }),
    ).toBeVisible();
  });
}
