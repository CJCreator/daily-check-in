import {
  authenticateAs,
  expect,
  mockServerFunctions,
  test,
  waitForScreen,
} from "../fixtures/playwright-fixtures";
import { AUTH_FIXTURES } from "../fixtures/auth-fixtures";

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

test("a former employee is offered no link that only leads Home", async ({
  page,
}) => {
  await authenticateAs(page, "employee");
  await mockServerFunctions(page);
  const headers = { "Access-Control-Allow-Origin": "*" };
  await page.route(/\/rest\/v1\/employees/, (route) => {
    const single = route
      .request()
      .headers()
      ["accept"]?.includes("vnd.pgrst.object+json");
    const me = {
      id: AUTH_FIXTURES.employee.employeeId,
      user_id: AUTH_FIXTURES.employee.userId,
      name: AUTH_FIXTURES.employee.name,
      email: AUTH_FIXTURES.employee.email,
      offboarding_status: "settled_and_archived",
    };
    return route.fulfill({ headers, json: single ? me : [me] });
  });
  const notice = (id: string, type: string, message: string) => ({
    id,
    type,
    message,
    read_at: null,
    created_at: new Date().toISOString(),
    related_entity_type: null,
    related_entity_id: null,
  });
  await page.route(/\/rest\/v1\/notifications/, (route) =>
    route.fulfill({
      headers,
      json: [
        notice("n1", "reimbursement_paid", "Your claim was paid."),
        notice("n2", "announcement", "Office closed on Friday."),
        notice("n3", "payslip_published", "Your payslip is ready."),
      ],
    }),
  );

  await page.goto("/profile");
  await waitForScreen(page);
  await page
    .getByRole("banner")
    .getByRole("button", { name: /notifications/i })
    .click();
  const list = page.getByRole("dialog", { name: "Notifications" });
  await expect(list.getByText("Your claim was paid.")).toBeVisible();
  await expect(list.getByText("Office closed on Friday.")).toBeVisible();
  await expect(list.getByRole("link")).toHaveCount(1);
  await expect(
    list.getByRole("link", { name: /payslip is ready/i }),
  ).toBeVisible();
});
