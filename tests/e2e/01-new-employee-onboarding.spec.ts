/**
 * UI test: the employee's first screens.
 *
 * Every call to Supabase is answered by tests/fixtures/playwright-fixtures.ts, not a real backend, so
 * these tests prove that the screens render, show the right controls for the role and stay free of
 * page errors. They do not prove business behaviour (punching in, leave logic): that is covered by
 * the unit, integration and real-database suites. Nothing here clicks a control that would call a
 * server function.
 */
import {
  authenticateAs,
  expect,
  openScreen,
  test,
} from "../fixtures/playwright-fixtures";

test.describe("Employee: home and requests", () => {
  test("home shows the punch controls and the recent-days matrix", async ({
    page,
  }) => {
    await authenticateAs(page, "employee");
    const screen = await openScreen(page, "/home", "My Day");

    await expect(
      page.getByRole("button", { name: /Check In: Office/ }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Remote \(WFH\)/ }),
    ).toBeVisible();
    await expect(
      page.getByText("Rolling 10-Day Attendance Matrix"),
    ).toBeVisible();

    screen.assertNoPageErrors();
  });

  test("the home shortcut to request history opens My Requests", async ({
    page,
  }) => {
    await authenticateAs(page, "employee");
    await openScreen(page, "/home", "My Day");

    await page.getByRole("link", { name: "View workflow history" }).click();
    await expect(page).toHaveURL(/\/requests/);
    await expect(
      page.getByRole("heading", { level: 1, name: "My Requests" }),
    ).toBeVisible();
  });

  test("an employee sees only their own navigation, not HR screens", async ({
    page,
  }) => {
    await authenticateAs(page, "employee");
    await openScreen(page, "/home", "My Day");

    const nav = page.getByRole("banner");
    await expect(nav.getByRole("link", { name: "Check In" })).toBeVisible();
    // (Not /Payroll/: keep the match exact so unrelated links do not count.)
    await expect(nav.getByRole("link", { name: "Payroll Runs" })).toHaveCount(
      0,
    );
    await expect(nav.getByRole("link", { name: "Salary Rules" })).toHaveCount(
      0,
    );
  });
});
